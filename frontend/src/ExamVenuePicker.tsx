import { PlacePicker } from './PlacePicker'
import type { Place } from './transit'

export interface ExamVenue {
  id?: string
  name: string
  region: string
  zone?: string
  levels?: string[]
  address: string
  lat?: number
  lng?: number
}
export type LocatedVenue = Place & ExamVenue
export interface VenueSelection { venue: ExamVenue; place: Place | null }

export function locatedVenue(venue: ExamVenue): LocatedVenue | null {
  if (typeof venue.lat !== 'number' || typeof venue.lng !== 'number') return null
  return {...venue, id: venue.id ?? 'exam-' + venue.region + '-' + venue.name, lat:venue.lat, lng:venue.lng}
}

function detail(venue: ExamVenue) {
  return [venue.zone, venue.levels?.join('·'), venue.address].filter(Boolean).join(' · ')
}

export function ExamVenuePicker({ label, venues, region, onRegion, selection, onChange, origin, nearest }: {
  label: string; venues: ExamVenue[]; region: string; onRegion: (region: string) => void
  selection: VenueSelection[]; onChange: (rows: VenueSelection[]) => void
  origin: Place | null; nearest: LocatedVenue[]
}) {
  const regions = [...new Set(venues.map(v => v.region))]
  const regional = venues.filter(v => v.region === region)
  return <>
    <label htmlFor="exam-region" className="field-label">{label}</label>
    <select id="exam-region" className="destination-mode" value={region} onChange={event => onRegion(event.target.value)}>
      <option value="">전국 · 출발지에서 가까운 5곳</option>
      {regions.map(value => <option key={value}>{value}</option>)}
    </select>
    {!region ? <>
      <p className="exam-source">{origin ? '좌표가 확인된 시험장 중 직선거리로 최대 5곳을 골랐습니다. 기본 추천 기준은 대중교통 최단 시간입니다.' : '출발지를 선택하면 가까운 시험장을 표시합니다.'}</p>
      <ul className="exam-venues">{nearest.map(place => <li key={place.id}><strong>{place.name}</strong><span>{place.zone ? detail(place) : place.region+' 관할 · '+place.address}</span></li>)}</ul>
    </> : <>
      <h3 className="field-label">{region} 시험장 {regional.length}곳 <small>선택 {selection.length} / 5</small></h3>
      <p className="exam-source">서로 다른 위치의 시험장 2~5곳을 선택하세요.</p>
      <ul className="venue-options">{regional.map(venue => {
        const checked = selection.some(row => row.venue === venue)
        const place = locatedVenue(venue)
        const sameLocation = selection.some(row => row.venue.address && row.venue.address === venue.address ||
          place && row.place && place.lat === row.place.lat && place.lng === row.place.lng)
        return <li key={venue.id ?? venue.name}><label>
          <input type="checkbox" checked={checked} disabled={!checked && (selection.length >= 5 || sameLocation)}
            onChange={() => onChange(checked ? selection.filter(row => row.venue !== venue) : [...selection, {venue, place}])}/>
          <span>{venue.name}<small className="venue-address">{detail(venue)}</small></span>
        </label></li>
      })}</ul>
      {selection.filter(row => !locatedVenue(row.venue)).map(row => <div key={row.venue.id ?? row.venue.name} className="exam-location">
        <strong>{row.venue.name}</strong>
        <p className="exam-source">등록된 도로명주소를 조회한 뒤 주소가 일치하는 결과를 선택하세요.</p>
        <PlacePicker label={row.venue.name} value={row.place} fixedAddress={row.venue.address}
          blocked={[...(origin ? [origin] : []), ...selection.flatMap(other => other !== row && other.place ? [other.place] : [])]}
          onChange={place => onChange(selection.map(item => item === row ? {...row, place} : item))}/>
      </div>)}
    </>}
  </>
}
