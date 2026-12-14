import { compareRoutes } from './routeCriteria'
export { routeMinimums } from './routeCriteria'
import { failureLabels, type Leg, type Result, type RouteSummary, type Sort } from './transit'

export type Filter = 'ALL' | Exclude<Leg['mode'], 'WALK'>
export type IndexedRoute = RouteSummary & { routeIndex: number }

export function matchingRoutes(result: Result, filter: Filter, sort: Sort): IndexedRoute[] {
  if (result.status !== 'OK') return []
  return [result, ...(result.alternatives ?? [])]
    .map((route, routeIndex) => ({ ...route, routeIndex }))
    .filter(({legs}) => filter === 'ALL' || (
      legs.some(leg => leg.mode === filter) &&
      legs.every(leg => leg.mode === 'WALK' || leg.mode === filter)
    ))
    .sort((a, b) => compareRoutes(a, b, sort))
}

export function rankDestinations(results: Result[], filter: Filter, sort: Sort) {
  const ordered: { id: string; routes: IndexedRoute[] }[] = []
  const excluded: { id: string; reason: string }[] = []
  for (const result of results) {
    const id = result.destinationId
    const routes = matchingRoutes(result, filter, sort)
    if (routes.length) ordered.push({ id, routes })
    else excluded.push({ id, reason: result.status === 'OK' ? '조건에 맞는 경로 없음' : failureLabels[result.status] })
  }
  ordered.sort((a, b) => compareRoutes(a.routes[0], b.routes[0], sort))
  return { ordered, excluded }
}
