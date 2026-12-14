import type { RouteSummary, Sort } from './transit'

const priorities = {
  duration: ['durationSeconds', 'transferCount', 'walkSeconds'],
  transfers: ['transferCount', 'durationSeconds', 'walkSeconds'],
  walking: ['walkSeconds', 'durationSeconds', 'transferCount'],
} as const

export function compareRoutes(a: RouteSummary, b: RouteSummary, sort: Sort) {
  for (const key of priorities[sort]) {
    const left = a[key] ?? Infinity
    const right = b[key] ?? Infinity
    if (left !== right) return left - right
  }
  // Stable sort preserves the response order for routes and input order for destinations.
  return 0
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
