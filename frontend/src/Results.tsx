import { useMemo, useState } from 'react'
import { Check, ChevronDown, ListFilter, Route, TriangleAlert } from 'lucide-react'
import { minutes, type Place, type Result, type Sort } from './transit'
import { destinationMarker } from './destinationMarkers'
import { Network } from './Network'
import { rankDestinations, type Filter } from './routeRanking'
import { Details, RouteAlternatives, RouteMetrics } from './RouteAlternatives'

const filters = [['ALL', '전체'], ['SUBWAY', '지하철'], ['BUS', '버스']] as const
const criteria = [['duration', '최단 시간'], ['transfers', '최소 환승'], ['walking', '최소 도보']] as const

export function Results({ title, results, destinations, origin, catalog }: { title: string; catalog: Map<string, Place>; results: Result[]; destinations: string[]; origin: string }) {
  const [sort, setSort] = useState<Sort>('duration')
  const [selected, setSelected] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('ALL')
  const mapPlaces = useMemo(() => destinations.map(id => catalog.get(id)!), [destinations, catalog])
  const [selections, setSelections] = useState<Map<string, number>>(() => new Map())
  const { ordered, excluded } = useMemo(() => rankDestinations(results, filter, sort), [results, filter, sort])
  const ranks = new Map(ordered.map(({id}, index) => [id, index + 1]))

  function changeCriteria(nextFilter: Filter, nextSort: Sort) {
    if (nextFilter === filter && nextSort === sort) return
    setFilter(nextFilter)
    setSort(nextSort)
    setSelections(new Map())
  }
  return <section className="results panel" aria-label="비교 결과">
    <div className="results-title"><div><span className="eyebrow"><Route size={15}/> 대중교통</span><h2>{title}</h2></div>
      <span className="result-count">{ordered.length} / {results.length}곳 비교 가능</span></div>
    <Network origin={catalog.get(origin)!} destinations={mapPlaces} ranks={ranks}
      selected={selected} onSelect={setSelected}/>
    <p className="summary">{catalog.get(origin)?.name} 출발</p>
    <div className="sort mode-filter" role="group" aria-label="교통수단">
      {filters.map(([value, label]) => <button type="button" key={value} aria-pressed={filter === value}
        onClick={() => changeCriteria(value, sort)}>{label}</button>)}
    </div>
    {ordered.length > 0 && <>
      <div className="sort" role="group" aria-label="추천 기준"><ListFilter size={16}/>
        {criteria.map(([value, label]) =>
          <button key={value} type="button" aria-pressed={sort === value} onClick={() => changeCriteria(filter, value)}>
            {sort === value && <Check size={13}/>} {label}
          </button>)}
      </div>
      <div className="cards">{ordered.map(({id, routes}) => {
        const place = catalog.get(id)!
        const marker = destinationMarker(id, destinations.indexOf(id), ranks)
        const open = selected === id
        const recommended = routes[0]
        const chosen = routes.find(route => route.routeIndex === selections.get(id)) ?? recommended
        const lines = recommended.legs.filter(leg => leg.mode !== 'WALK').map(leg => leg.lineName ?? (leg.mode === 'BUS' ? '버스' : '지하철'))
        return <article className={'result-card' + (open ? ' selected' : '')} key={id}>
          <button className="card-button" type="button" aria-expanded={open} onClick={() => setSelected(open ? null : id)}>
            <span className="rank" style={{color: marker.color}}>{marker.label}</span>
            <strong>{place.name}</strong>
            <b>{minutes(recommended.durationSeconds)}</b>
            <ChevronDown size={16}/>
            <span className="card-main">
              {place.address && <span>{place.address}</span>}
              <RouteMetrics route={recommended}/>
              <span>{lines.join(' → ') || (recommended.legs.length ? '도보' : '이용 노선 정보 없음')}</span>
              <span className="route-count">경로 {routes.length}개 {open ? '접기' : '보기'}</span>
            </span>
          </button>
          {open && <>
            {routes.length > 1 && <RouteAlternatives key={filter + sort} routes={routes} selectedIndex={chosen.routeIndex}
              onSelect={index => setSelections(previous => new Map(previous).set(id, index))}/>}
            <Details origin={catalog.get(origin)!} route={chosen} place={place}/>
          </>}
        </article>
      })}</div>
    </>}
    {excluded.length > 0 && <section className="failures"><h3><TriangleAlert size={16}/>{ordered.length ? '비교에서 제외된 목적지' : '비교 가능한 경로가 없습니다'}</h3>
      {excluded.map(r => <div key={r.id} className={selected === r.id ? 'selected-failure' : undefined}><button type="button" aria-pressed={selected === r.id} onClick={() => setSelected(r.id)}><strong>{catalog.get(r.id)?.name}</strong></button><span>{r.reason}</span></div>)}
    </section>}
  </section>
}
