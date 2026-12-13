import { failureLabels, type Leg, type Result, type RouteSummary, type Sort } from './transit'

export type Filter = 'ALL' | Exclude<Leg['mode'], 'WALK'>
export type IndexedRoute = RouteSummary & { routeIndex: number }

const priorities = {
  duration: ['durationSeconds', 'transferCount', 'walkSeconds'],
  transfers: ['transferCount', 'durationSeconds', 'walkSeconds'],
  walking: ['walkSeconds', 'durationSeconds', 'transferCount'],
} as const

function compareRoutes(a: RouteSummary, b: RouteSummary, sort: Sort) {
  for (const key of priorities[sort]) {
    const left = a[key] ?? Infinity
    const right = b[key] ?? Infinity
    if (left !== right) return left - right
  }
  // Stable sort preserves the response order for routes and input order for destinations.
  return 0
}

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

export function routeMinimums(routes: RouteSummary[]) {
  const minimums = { durationSeconds: Infinity, transferCount: Infinity, walkSeconds: Infinity }
  for (const route of routes) {
    for (const key of priorities.duration) {
      const value = route[key]
      if (value !== null && value < minimums[key]) minimums[key] = value
    }
  }
  return minimums
}
