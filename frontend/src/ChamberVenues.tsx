import venueData from './chamberVenues.json'
import { nearestPlaces } from './nearestPlaces'
import type { Place } from './transit'

interface Venue {
  id: string
  region: string
  name: string
  address: string
  lat?: number
  lng?: number
  written: number[]
  practical: number[]
}

const venues: Venue[] = venueData
const regions = ['특별광역시','경기도','강원특별자치도','충청북도','충청남도','전북특별자치도','전남광주통합특별시','경상북도','경상남도','제주도']
interface Directory { region: string; subject: 'written' | 'practical' }
export const initialDirectory: Directory = {region: regions[0], subject: 'written'}

export function nearestWrittenVenues(origin: Place | null, grade: number): Place[] {
  const located = venues.flatMap(({id, name, address, lat, lng, written}) =>
    written.includes(grade) && typeof lat === 'number' && typeof lng === 'number'
      ? [{id, name, address, lat, lng}] : [])
  return nearestPlaces(origin, located)
}

export function ChamberVenues({grade, onGrade, origin, nearest, directory, onDirectory}: {
  directory: Directory; onDirectory: (next: Directory) => void
  grade: number; onGrade: (grade: number) => void; origin: Place | null; nearest: Place[]
}) {
  const {region, subject} = directory
  const listed = venues.filter(venue => venue.region === region && venue[subject].includes(grade))
  return <>
    <label className="field-label" htmlFor="chamber-grade">컴퓨터활용능력 급수</label>
    <select id="chamber-grade" className="destination-mode" value={grade} onChange={event => onGrade(Number(event.target.value))}>
      <option value="1">1급</option><option value="2">2급</option>
    </select>
    <h3 className="field-label">가까운 필기 시험장 {nearest.length}곳</h3>
    <p className="exam-source">{!origin ? '출발지를 선택하세요.' : nearest.length
      ? '좌표가 확인된 전국 시험장에서 직선거리로 최대 5곳을 골랐습니다. 기본 추천 기준은 대중교통 최단 시간입니다.'
      : '비교할 수 있는 시험장 좌표가 없습니다.'}</p>
    <ul className="exam-venues">{nearest.map(place =>
      <li key={place.id}><strong>{place.name}</strong><span>{place.address}</span></li>)}</ul>
    <details className="chamber-directory">
      <summary>지역별 상시검정 시험장 목록</summary>
      <label className="field-label" htmlFor="chamber-subject">목록 조회 종목</label>
      <select id="chamber-subject" className="destination-mode" value={subject}
        onChange={event => onDirectory({...directory, subject: event.target.value === 'practical' ? 'practical' : 'written'})}>
        <option value="written">컴퓨터활용능력 - 필기</option>
        <option value="practical">컴퓨터활용능력 - 실기</option>
      </select>
      <label className="field-label" htmlFor="chamber-region">시험장 지역</label>
      <select id="chamber-region" className="destination-mode" value={region} onChange={event => onDirectory({...directory, region:event.target.value})}>
        {regions.map(name => <option key={name}>{name}</option>)}
      </select>
      <h3 className="field-label">{region} {grade}급 {subject === 'written' ? '필기' : '실기'} 시험장 {listed.length}곳</h3>
      {listed.length ? <ul className="exam-venues">{listed.map(venue =>
        <li key={venue.id}><strong>{venue.name}</strong><span>{venue.address}</span></li>)}</ul>
        : <p className="exam-source">해당 조건에 등록된 시험장이 없습니다.</p>}
    </details>
    <p className="exam-source">시험장 목록은 2026.12.07 조회 기준입니다. 응시할 날짜의 개설 여부와 잔여석은 <a href="https://license.korcham.net/ex/dailyExamPlaceConf.do" target="_blank" rel="noopener noreferrer">대한상공회의소 자격평가사업단</a>에서 확인하세요.</p>
  </>
}
