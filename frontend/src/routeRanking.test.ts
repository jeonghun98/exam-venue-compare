import { expect, it } from 'vitest'
import { matchingRoutes, rankDestinations, routeMinimums } from './routeRanking'
import type { Leg, Result, RouteSummary } from './transit'

function route(durationSeconds: number | null, transferCount: number | null, walkSeconds: number | null,
  ...modes: Leg['mode'][]): RouteSummary {
  return { durationSeconds, transferCount, walkSeconds,
    legs: modes.map(mode => ({ mode, lineName: null, from: null, to: null, durationSeconds: null })) }
}

function result(destinationId: string, first: RouteSummary, ...alternatives: RouteSummary[]): Result {
  return { destinationId, provider: 'MOCK', status: 'OK', ...first, alternatives }
}

const fastest = route(1800, 2, 300, 'SUBWAY', 'BUS')
const direct = route(2100, 0, 240, 'WALK', 'BUS')
const shortWalk = route(2400, 1, 0, 'SUBWAY', 'WALK')
const a = result('A', fastest, direct, shortWalk)

it('collects the representative and every alternative with its original index', () => {
  const many = result('A', fastest, ...Array.from({length: 25}, () => direct))
  expect(matchingRoutes(many, 'ALL', 'duration').map(r => r.routeIndex))
    .toEqual(Array.from({length: 26}, (_, i) => i))
})

it('accepts an empty alternatives array', () => {
  expect(matchingRoutes(result('A', fastest), 'ALL', 'duration')).toMatchObject([{...fastest, routeIndex: 0}])
})

it('accepts a response without alternatives', () => {
  const single = result('A', fastest)
  delete single.alternatives
  expect(matchingRoutes(single, 'ALL', 'duration')).toMatchObject([{...fastest, routeIndex: 0}])
})

it.each([
  ['duration', [0, 1, 2]],
  ['transfers', [1, 0, 2]],
  ['walking', [2, 1, 0]],
] as const)('recommends the best route for %s before ranking destinations', (sort, expected) => {
  const candidate = result('A', fastest, direct, {...shortWalk, transferCount: 2})
  expect(matchingRoutes(candidate, 'ALL', sort).map(r => r.routeIndex)).toEqual(expected)
})

it.each([
  ['duration', route(60, 2, 0), route(60, 1, 20), route(60, 1, 10)],
  ['transfers', route(70, 1, 0), route(60, 1, 20), route(60, 1, 10)],
  ['walking', route(70, 0, 10), route(60, 2, 10), route(60, 1, 10)],
] as const)('applies both secondary metrics in order for %s', (sort, first, second, third) => {
  expect(matchingRoutes(result('A', first, second, third), 'ALL', sort).map(r => r.routeIndex)).toEqual([2, 1, 0])
})

it.each(['duration', 'transfers', 'walking'] as const)('sorts null after zero for %s', sort => {
  const routes = matchingRoutes(result('A', route(null, null, null), route(0, 0, 0)), 'ALL', sort)
  expect(routes.map(r => r.routeIndex)).toEqual([1, 0])
  expect(routeMinimums(routes)).toEqual({ durationSeconds: 0, transferCount: 0, walkSeconds: 0 })
})

it('keeps distinct tied lines in response order and tied destinations in input order', () => {
  const first = result('Z', direct, route(2100, 0, 240, 'SUBWAY'))
  const second = result('B', direct)
  const { ordered } = rankDestinations([first, second], 'ALL', 'walking')
  expect(ordered.map(item => item.id)).toEqual(['Z', 'B'])
  expect(ordered[0].routes.map(r => r.routeIndex)).toEqual([0, 1])
  expect(ordered[0].routes.map(r => r.legs.at(-1)?.mode)).toEqual(['BUS', 'SUBWAY'])
})

it.each([
  ['BUS', [1, 3]],
  ['SUBWAY', [2, 4]],
  ['ALL', [0, 1, 2, 3, 4, 5, 6]],
] as const)('keeps all matching routes for %s, including access walks', (filter, expected) => {
  const options = result('A', fastest, direct, shortWalk, route(2500, 0, 60, 'BUS'),
    route(2600, 1, 0, 'SUBWAY'), route(2700, 0, 0, 'WALK'), route(2800, null, null))
  expect(matchingRoutes(options, filter, 'duration').map(r => r.routeIndex)).toEqual(expected)
})

it('skips failures even if they have alternatives and distinguishes a filter mismatch', () => {
  const failed = {...a, status: 'NO_ROUTE' as const}
  expect(matchingRoutes(failed, 'ALL', 'duration')).toEqual([])
  expect(rankDestinations([failed, result('B', fastest)], 'BUS', 'duration')).toEqual({
    ordered: [], excluded: [{id: 'A', reason: '경로 없음'}, {id: 'B', reason: '조건에 맞는 경로 없음'}],
  })
})

it('leaves the source array, alternatives, metrics and legs untouched', () => {
  const input = [result('B', shortWalk), structuredClone(a)]
  const before = structuredClone(input)
  for (const item of input) {
    Object.freeze(item.alternatives)
    Object.freeze(item.legs)
    Object.freeze(item)
  }
  Object.freeze(input)
  rankDestinations(input, 'ALL', 'walking')
  rankDestinations(input, 'BUS', 'duration')
  expect(input).toEqual(before)
})

it('compares the 30-minute and 35-minute A routes with the 32-minute B route under each criterion', () => {
  const input = [result('B', route(1920, 1, 30)), result('A', fastest, direct)]
  const best = (sort: Parameters<typeof rankDestinations>[2]) =>
    rankDestinations(input, 'ALL', sort).ordered.map(({id, routes}) => [id, routes[0].durationSeconds])
  expect(best('duration')).toEqual([['A',1800], ['B',1920]])
  expect(best('transfers')).toEqual([['A',2100], ['B',1920]])
  expect(best('walking')).toEqual([['B',1920], ['A',2100]])
})
