import {compareRoutes, routeMinimums} from '../frontend/src/routeCriteria.ts'

const statuses = ['OK','NO_ROUTE','UPSTREAM_TIMEOUT','UPSTREAM_ERROR','RATE_LIMITED']
const ratio = (n, d) => d ? n / d : null
const minutes = seconds => seconds == null ? null : seconds / 60

function countsFor(rows) {
  const counts = Object.fromEntries([...statuses, 'UNMEASURED'].map(key => [key, 0]))
  for (const row of rows) counts[row?.status ?? 'UNMEASURED']++
  return counts
}

// M3-1: fastest uses its own tie-breaks, but the two other minima can come
// from different alternatives. Never retain raw routes, legs or identifiers.
function project(row) {
  if (row.status !== 'OK') return {status:row.status}
  const routes = [row, ...(row.alternatives ?? [])]
  for (const route of routes) {
    const valid = n => Number.isSafeInteger(n) && n >= 0
    if (!valid(route.durationSeconds) ||
        (route.transferCount != null && !valid(route.transferCount)) ||
        (route.walkSeconds != null && !valid(route.walkSeconds))) throw Error('INVALID_RESPONSE')
  }
  const {durationSeconds, transferCount, walkSeconds} = routes.sort((a,b) => compareRoutes(a,b,'duration'))[0]
  const minima = routeMinimums(routes)
  const projection = {status:'OK', durationSeconds}
  if (Number.isFinite(minima.transferCount)) {
    projection.transferCount = transferCount
    projection.minimumTransfers = minima.transferCount
  }
  if (Number.isFinite(minima.walkSeconds)) {
    projection.walkSeconds = walkSeconds
    projection.minimumWalking = minima.walkSeconds
  }
  return projection
}

// Rows follow candidate distance order. A null row has not been measured.
export function evaluate(rows, reference = 20) {
  const counts = countsFor(rows)
  const successes = rows.flatMap((row, index) => {
    if (row?.status !== 'OK') return []
    const summary = row.alternatives ? project(row) : row
    return [{...summary, index, minimumTransfers:summary.minimumTransfers ?? summary.transferCount,
      minimumWalking:summary.minimumWalking ?? summary.walkSeconds}]
  })
  successes.sort((a,b) => compareRoutes(a,b,'duration'))
  const top = successes.slice(0, 3)
  const best = successes[0]?.durationSeconds
  const min = key => Math.min(...successes.map(row => row[key] ?? Infinity))
  const transfers = min('minimumTransfers'), walking = min('minimumWalking')
  const limits = [5,10,15,20].filter(n => n <= reference)
  if (reference === Infinity) limits.push(Infinity)
  return {
    referenceSize:rows.length, counts, zeroSuccess:!successes.length,
    partial:counts.OK + counts.NO_ROUTE !== rows.length || rows.length === 0,
    policies:limits.map(limit => {
      const subset = rows.slice(0, limit)
      const winner = successes.find(({index}) => index < limit)
      const included = top.filter(({index}) => index < limit).length
      const missedSeconds = winner ? winner.durationSeconds - best : null
      const hasMinimum = (key, value) => Number.isFinite(value)
        ? successes.some(row => row.index < limit && row[key] === value) : null
      return {
        policy:limit === Infinity ? 'ALL' : 'TOP_' + limit, limit:limit === Infinity ? rows.length : limit,
        size:subset.length, counts:countsFor(subset), zeroSuccess:!winner,
        fastestIncluded:best === undefined ? null : winner?.durationSeconds === best,
        minTransfersIncluded:hasMinimum('minimumTransfers', transfers),
        minWalkingIncluded:hasMinimum('minimumWalking', walking),
        topThreeIncluded:included, topThreeSize:top.length, topThreeRate:ratio(included,top.length),
        missedSeconds, missedMinutes:minutes(missedSeconds),
      }
    }),
  }
}

// Complete and partial samples never share a denominator.
export function summarize(runs) {
  function aggregate(group) {
    const buckets = new Map()
    for (const run of group) {
      for (const row of run.policies) {
        if (!buckets.has(row.policy)) buckets.set(row.policy, [])
        buckets.get(row.policy).push(row)
      }
    }
    const policies = Array.from(buckets, ([policy, rows]) => {
      const sum = key => rows.reduce((n,row) => n + row[key], 0)
      const hits = key => rows.filter(row => row[key] != null)
      const rate = key => ratio(sum(key), hits(key).length)
      const losses = hits('missedSeconds').map(row => row.missedSeconds).sort((a,b) => a-b)
      const samples = losses.length
      const percentile = p => losses[Math.ceil(samples*p)-1] ?? null
      const missedSeconds = {mean:ratio(sum('missedSeconds'),samples), max:percentile(1),
        p50:percentile(0.5), p95:percentile(0.95)}
      const missedMinutes = Object.fromEntries(Object.entries(missedSeconds).map(([k,v]) => [k,minutes(v)]))
      return {
        policy, candidates:sum('size'), successes:rows.reduce((n,row) => n + row.counts.OK,0),
        fastestRate:rate('fastestIncluded'), fastestSamples:hits('fastestIncluded').length,
        topThreeRate:ratio(sum('topThreeIncluded'),sum('topThreeSize')), topThreeSamples:sum('topThreeSize'),
        minTransfersRate:rate('minTransfersIncluded'), minTransfersSamples:hits('minTransfersIncluded').length,
        minWalkingRate:rate('minWalkingIncluded'), minWalkingSamples:hits('minWalkingIncluded').length,
        missedSeconds, missedMinutes, lossSamples:samples,
        missed5mRate:ratio(losses.filter(n => n >= 300).length,samples),
        missed10mRate:ratio(losses.filter(n => n >= 600).length,samples),
      }
    })
    return {samples:group.length, policies}
  }
  return {complete:aggregate(runs.filter(run => !run.partial)), partial:aggregate(runs.filter(run => run.partial))}
}

export function batches(candidates) {
  const groups = []
  let start = 0
  while (candidates.length - start >= 2) {
    const size = candidates.length - start === 6 ? 4 : 5
    groups.push(candidates.slice(start, start + size))
    start += size
  }
  return groups
}

export function measurements(group, provider, results) {
  if (!Array.isArray(results) || results.length !== group.length) throw Error('INVALID_RESPONSE')
  const byId = new Map(results.map(row => [row.destinationId, row]))
  return group.map(({id}) => {
    const row = byId.get(id)
    if (!row || row.provider !== provider || !statuses.includes(row.status)) throw Error('INVALID_RESPONSE')
    return project(row)
  })
}

export async function measure(candidates, post, reference = 20, stopBefore = () => null) {
  const rows = Array(candidates.length).fill(null)
  const started = performance.now()
  const milestones = []
  let posts = 0
  let received = 0
  let stopped = candidates.length < 2 ? 'INSUFFICIENT_CANDIDATES' : null
  for (const group of batches(candidates)) {
    stopped = stopBefore()
    if (stopped) break
    posts++
    try {
      const {results, stop} = await post(group)
      for (const result of results) rows[received++] = result
      milestones.push({received, elapsedMs: performance.now() - started})
      if (stop) { stopped = stop; break }
    } catch {
      stopped = 'POST_FAILED'
      break
    }
  }
  return {posts, stopped, milestones, elapsedMs:performance.now()-started, ...evaluate(rows, reference)}
}
