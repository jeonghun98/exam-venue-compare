export interface Place { id: string; name: string; lng: number; lat: number; address?: string }
export const places: Place[] = [
  { id: 'seoul', name: '서울역', lng: 126.9723, lat: 37.5559 },
  { id: 'hongdae', name: '홍대입구역', lng: 126.9237, lat: 37.5572 },
  { id: 'yeouido', name: '여의도역', lng: 126.9244, lat: 37.5216 },
  { id: 'gangnam', name: '강남역', lng: 127.0276, lat: 37.4979 },
  { id: 'sindorim', name: '신도림역', lng: 126.8913, lat: 37.5088 },
  { id: 'yongsan', name: '용산역', lng: 126.9648, lat: 37.5298 },
]
export const placeById = new Map(places.map(place => [place.id, place]))
export const failureLabels = {
  NOT_OPERATING: '지정 시각 운행 안 함',
  SERVICE_UNKNOWN: '지정 시각 운행 여부 미확인',
  NO_ROUTE: '경로 없음',
  UPSTREAM_TIMEOUT: '응답 시간 초과',
  UPSTREAM_ERROR: '경로 제공자 오류',
  RATE_LIMITED: '조회 한도 초과',
}
export type Status = 'OK' | keyof typeof failureLabels
export interface Leg {
  mode: 'WALK' | 'BUS' | 'SUBWAY'
  lineName: string | null
  from: string | null
  to: string | null
  durationSeconds: number | null
}
export interface RouteSummary {
  durationSeconds: number | null
  transferCount: number | null
  walkSeconds: number | null
  legs: Leg[]
}
export interface Result extends RouteSummary {
  destinationId: string
  status: Status
  provider: string
  requestedDepartureAt?: string
  serviceStatus?: 'OPERATING' | 'NOT_OPERATING' | 'UNKNOWN'
  timeBasis?: 'SERVICE_CHECKED'
  alternatives?: RouteSummary[]
}
export type Sort = 'duration' | 'transfers' | 'walking'
export const minutes = (s: number | null) => s === null ? '정보 없음' : Math.ceil(s / 60) + '분'
export async function compare(origin: Place, destinations: Place[], departureAt?: string): Promise<Result[]> {
  const location = ({id, name, lng, lat}: Place) => ({id, name, lng, lat})
  const response = await fetch('/api/route-comparisons', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ origin: location(origin), destinations: destinations.map(location), departureAt }),
  })
  if (!response.ok) {
    if (response.status === 400) {
      const error = await response.json()
      throw new Error(error.message)
    }
    throw new Error('비교 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.')
  }
  const results: Result[] = (await response.json()).results
  // An older server may silently ignore the optional request field.
  if (departureAt && (!results.length || results.some(row =>
    !row.requestedDepartureAt || Date.parse(row.requestedDepartureAt) !== Date.parse(departureAt)
    || row.provider !== results[0].provider || !['MOCK','TMAP'].includes(row.provider)
    || row.timeBasis !== 'SERVICE_CHECKED' || (row.status === 'OK' && row.serviceStatus !== 'OPERATING')
  ))) throw new Error('지정 시각 기준의 경로인지 확인할 수 없습니다.')
  return results
}
