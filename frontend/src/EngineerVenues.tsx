import venues from './engineerVenues.json'
import { nearestPlaces } from './nearestPlaces'
import { ExamVenuePicker, locatedVenue, type LocatedVenue } from './ExamVenuePicker'
import type { ComponentProps } from 'react'
import type { Place } from './transit'

const located = venues.map(locatedVenue).filter((p): p is LocatedVenue => p !== null)

export function nearestVenues(origin: Place | null, limit?: number) {
  return nearestPlaces(origin, located, limit)
}

export function EngineerVenues(props: Omit<ComponentProps<typeof ExamVenuePicker>, 'label' | 'venues'>) {
  return <>
    <p className="exam-source">2026년 정기 기사 제1회 필기 개설 목록입니다. 이 자료에는 종목별 구분이 없습니다. 응시할 회차의 종목별 시험장과 잔여석은 <a href="https://www.q-net.or.kr/" target="_blank" rel="noopener noreferrer">큐넷 원서접수</a>에서 확인하세요.</p>
    <ExamVenuePicker {...props} venues={venues} label="관할기관"/>
  </>
}
