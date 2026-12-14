import historyData from './historyVenues2026.json'
import { locatedVenue, type ExamVenue, type LocatedVenue } from './ExamVenuePicker'
import { nearestPlaces } from './nearestPlaces'
import type { Place } from './transit'

export const historyVenueSource = 'https://www.historyexam.go.kr/pageLink.do?area=01&link=examArea'
export const historyVenues: ExamVenue[] = historyData
const located = historyVenues.map(locatedVenue).filter((p): p is LocatedVenue => p !== null)

export function nearestHistoryVenues(origin: Place | null, limit?: number) {
  return nearestPlaces(origin, located, limit)
}
