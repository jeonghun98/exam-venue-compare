// Requires the dedicated loopback server described in docs/candidate-selection-analysis.md.
import {parseArgs} from 'node:util'
import {request} from 'node:http'
import {json} from 'node:stream/consumers'
import {origins, presets} from './chamber-origins.mjs'
import {buildings, candidatesFor, loadCatalog} from './chamber-candidates.mjs'
import {batches, measure, measurements, summarize} from './chamber-metrics.mjs'

function integer(value, min, max) {
  const n = Number(value)
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) throw Error('Invalid numeric option.')
  return n
}

function options() {
  const {values} = parseArgs({options:{
    port:{type:'string',default:'18081'}, grade:{type:'string'}, exam:{type:'string',default:'chamber'},
    origin:{type:'string'}, preset:{type:'string'}, all:{type:'boolean'}, limit:{type:'string'},
    live:{type:'boolean'}, budget:{type:'string'}, 'per-minute':{type:'string'}, 'dry-run':{type:'boolean'},
  }})
  const dryRun = !!values['dry-run']
  if ((values.origin != null && values.preset != null) || (values.all && values.limit != null) ||
      (values.exam !== 'chamber' && values.grade != null)) throw Error('Conflicting options.')
  if (values.live && !dryRun && process.env.CI) throw Error('Live experiments require local execution.')
  const ids = values.preset == null ? [values.origin ?? 'seoul'] : presets[values.preset]
  if (!Array.isArray(ids) || !ids.every(id => origins.some(o => o.id === id))) throw Error('Unknown origin.')
  const limit = integer(values.limit ?? '20',5,20)
  if (limit % 5) throw Error('Unknown policy.')
  const liveLimit = key => (!values.live || dryRun) && values[key] == null ? null : integer(values[key],1,999999999)
  return {
    provider:values.live ? 'KAKAO' : 'MOCK', dryRun, exam:values.exam,
    grade:values.exam === 'chamber' ? integer(values.grade ?? '1',1,2) : null,
    selected:ids.map(id => origins.find(origin => origin.id === id)),
    reference:values.all ? Infinity : limit, scope:values.all ? 'all' : 'nearest' + limit,
    budget:liveLimit('budget'), perMinute:liveLimit('per-minute'),
    base:'http://127.0.0.1:' + integer(values.port,1,65535),
  }
}

async function preflight({base,provider,budget,perMinute}) {
  const response = await fetch(base + '/api/chamber-experiment',{redirect:'error',signal:AbortSignal.timeout(10000)})
  if (!response.ok) throw Error('Dedicated experiment server unavailable.')
  const config = await response.json()
  if (config.provider !== provider || config.stopped !== null || config.externalStarts !== 0 ||
      (provider === 'KAKAO' && (config.budget !== budget || config.perMinute !== perMinute))) {
    throw Error('Experiment server provider, limits or initial state mismatch.')
  }
}

const clock = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',
  day:'2-digit',hour:'2-digit',hourCycle:'h23'})
const location = ({id,name,lat,lng}) => ({id,name,lat,lng})

// Five destinations at one start per minute may exceed fetch's 300 s header timeout.
// Bare http.request does not follow redirects or retry a failed batch.
function postBatch(base, origin, group, signal) {
  return new Promise((resolve,reject) => {
    const req = request(base + '/api/route-comparisons', {
      method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(360000)]),
      headers:{'Content-Type':'application/json','X-OneSearch-Experiment':'1'},
    }, resolve)
    req.on('error',reject)
    req.end(JSON.stringify({origin:location(origin),destinations:group.map(location)}))
  })
}

async function measureOrigin(options, origin, candidates, state, signal) {
  const {base, provider, budget, reference, exam, grade, scope} = options
  const started = new Date()
  let externalStarts = 0, localRejections = 0, upstreamLimits = 0, authFailures = 0, skipped = 0
  const stopBefore = () => state.stopped ?? (signal.aborted ? 'INTERRUPTED'
    : provider === 'KAKAO' && state.spent >= budget ? 'BUDGET_EXHAUSTED' : null)
  const result = await measure(candidates, async group => {
    const response = await postBatch(base,origin,group,signal)
    if (response.statusCode !== 200) {
      response.resume()
      throw Error('POST_FAILED')
    }
    const count = key => integer(response.headers['x-experiment-' + key.toLowerCase()], 0, group.length)
    const starts = count('External-Starts'), rejected = count('Local-Rejections')
    const limited = count('Upstream-Limits'), denied = count('Auth-Failures'), omitted = count('Skipped')
    if ((provider === 'MOCK' && starts !== 0) || (provider === 'KAKAO' && state.spent + starts > budget)) {
      throw Error('INVALID_COUNTER')
    }
    state.spent += starts
    externalStarts += starts
    localRejections += rejected
    upstreamLimits += limited
    authFailures += denied
    skipped += omitted
    const {results} = await json(response)
    const measured = measurements(group.slice(0,group.length-omitted), provider, results)
    const stop = denied ? 'AUTH_FAILURE' : limited ? 'UPSTREAM_LIMIT' : rejected ? 'LOCAL_LIMIT' : omitted ? 'STOPPED' : null
    return {results:measured, stop}
  }, reference, stopBefore)
  const {milestones, ...aggregate} = result
  const externalCountComplete = result.posts === milestones.length
  if (signal.aborted && !externalCountComplete) aggregate.stopped = 'INTERRUPTED'
  state.stopped = aggregate.stopped
  return {provider,origin:origin.id,exam,grade,scope,startedAt:started.toISOString(),timeSlot:clock.format(started)+' KST',
    ...aggregate, externalStarts, externalCountComplete, localRejections, upstreamLimits, authFailures, skipped,
    completedBatches:milestones.length}
}

async function run() {
  const config = options()
  const {provider,exam,grade,scope,reference,selected,budget,perMinute} = config
  const catalog = buildings(await loadCatalog(exam,grade))
  const plans = selected.map(origin => ({origin, candidates:candidatesFor(origin,catalog,reference)}))
  const expectedPosts = plans.reduce((n,p) => n + batches(p.candidates).length,0)
  const liveCalls = plans.reduce((n,p) => n + (p.candidates.length < 2 ? 0 : p.candidates.length),0)
  const plan = {provider,exam,grade,scope,budget,perMinute,expectedPosts,liveCalls,
    expectedExternalStarts:provider === 'KAKAO' ? Math.min(budget ?? Infinity,liveCalls) : 0,
    origins:plans.map(({origin,candidates}) => ({origin:origin.id,referenceSize:candidates.length}))}
  if (config.dryRun) {
    console.log(JSON.stringify({dryRun:true,...plan}))
    return
  }
  console.error(JSON.stringify({plan}))
  await preflight(config)
  const controller = new AbortController()
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,() => controller.abort())
  const state = {spent:0, stopped:null}
  const started = performance.now()
  const runs = []
  for (const {origin,candidates} of plans) {
    runs.push(await measureOrigin(config,origin,candidates,state,controller.signal))
  }
  const result = runs.length === 1 ? runs[0] : {provider,exam,grade,scope,runs,
    posts:runs.reduce((n,run) => n + run.posts,0), externalStarts:state.spent,
    externalCountComplete:runs.every(run => run.externalCountComplete),
    stopped:state.stopped, partial:runs.some(run => run.partial), elapsedMs:performance.now()-started}
  console.log(JSON.stringify({...result,summary:summarize(runs)}))
  if (state.stopped) process.exitCode = 1
}

run().catch(() => {
  console.error('Experiment could not start. Check the CLI arguments and dedicated loopback server configuration.')
  process.exitCode = 1
})
