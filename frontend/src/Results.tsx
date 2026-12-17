import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, ListFilter, LoaderCircle, Plus, Route, TriangleAlert } from 'lucide-react'
import { minutes, type Place, type Result, type Sort } from './transit'
import { destinationMarker } from './destinationMarkers'
import { Network } from './Network'
import { rankDestinations, type Filter } from './routeRanking'
import { Details, RouteAlternatives, RouteMetrics } from './RouteAlternatives'
import { seoulDate, seoulTime } from './seoulTime'

function Arrival({departure, seconds}: {departure:string; seconds:number | null}) {
  if (seconds === null) return null
  const start = Date.parse(departure)
  // Use the same whole-minute estimate as the duration shown on the card.
  const end = start + Math.ceil(seconds / 60) * 60000
  const day = seoulDate(end)
  const prefix = day === seoulDate(start) ? '' : day === seoulDate(start + 86400000) ? '다음 날 ' : day + ' '
  return <span className="arrival">계산상 도착 {prefix}{seoulTime(end)}</span>
}

const filters = [['ALL', '전체'], ['SUBWAY', '지하철'], ['BUS', '버스']] as const
const criteria = [['duration', '최단 시간'], ['transfers', '최소 환승'], ['walking', '최소 도보']] as const

export type ExpansionState = 'ready' | 'loading' | 'failed' | 'complete'
interface Expansion { state: ExpansionState; count: number; onExpand: () => void }

function MoreVenues({state, count, onExpand, compared}: Expansion & {compared:number}) {
  if (state === 'failed') return <p role="alert">시험장을 추가로 조회하지 못했습니다. 기존 결과는 그대로입니다. 처음부터 다시 비교하려면 ‘시험장 경로 비교하기’를 눌러 주세요.</p>
  if (state === 'complete') return <p role="status">시험장 {compared}곳을 조회했습니다. 새로 비교하면 가까운 5곳부터 다시 조회합니다.</p>
  if (count === 1) return <p>남은 시험장이 1곳입니다. 추가 비교에는 최소 2곳이 필요합니다.</p>
  return <>
    <p>직선거리 {compared+1}~{compared+count}위 시험장 중 더 빠른 경로가 있을 수 있습니다.</p>
    <button type="button" className="submit" disabled={state === 'loading'} onClick={onExpand}>
      {state === 'loading' ? <><LoaderCircle size={17} className="spin"/> 시험장 추가 조회 중…</>
        : <><Plus size={17}/> 시험장 {count}곳 더 비교하기</>}
    </button>
  </>
}

export function Results({ title, results, destinations, origin, expansion }: {
  title: string; results: Result[]; destinations: Place[]; origin: Place; expansion?: Expansion
}) {
  const departure = results[0]?.requestedDepartureAt
  const [sort, setSort] = useState<Sort>('duration')
  const [selected, setSelected] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('ALL')
  const catalog = new Map(destinations.map(place => [place.id, place]))
  const [selections, setSelections] = useState<Map<string, number>>(() => new Map())
  const { ordered, excluded } = useMemo(() => rankDestinations(results, filter, sort), [results, filter, sort])
  const ranks = new Map(ordered.map(({id}, index) => [id, index + 1]))
  const summary = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    // Bring the new ranking into view unless the user moved to another control.
    if (expansion?.state === 'complete' && document.activeElement === document.body) {
      summary.current?.focus({preventScroll:true})
      summary.current?.scrollIntoView?.({block:'start'})
    }
  }, [expansion?.state])

  function changeCriteria(nextFilter: Filter, nextSort: Sort) {
    if (nextFilter === filter && nextSort === sort) return
    setFilter(nextFilter)
    setSort(nextSort)
    setSelections(new Map())
  }
  return <section className="results panel" aria-label="비교 결과">
    <div className="results-title"><div><span className="eyebrow"><Route size={15}/> 대중교통</span><h2>{title}</h2></div>
      <span className="result-count">{ordered.length} / {results.length}곳 비교 가능</span></div>
    {departure && <div className="time-basis">
      <strong>{seoulDate(Date.parse(departure))} {seoulTime(Date.parse(departure))} 출발 기준 (한국 시간)</strong>
      <p>{results[0].provider === 'MOCK' ? '샘플 경로 · 운행 여부도 가상 정보입니다.' : 'TMAP · 지정 시각에 운행하는 경로만 비교합니다.'}</p>
      <p>계산상 도착은 출발시각에 예상 이동시간을 더한 값입니다. 배차 대기시간 반영 여부는 확인되지 않았으며 실시간 정보가 아닙니다.</p>
    </div>}
    <Network origin={origin} destinations={destinations} ranks={ranks}
      selected={selected} onSelect={setSelected}/>
    <p className="summary" ref={summary} tabIndex={-1}>{origin.name} 출발
      {expansion && <> · 직선거리로 가까운 시험장 {destinations.length}곳 조회</>}
      {expansion?.state === 'complete' && <span>처음 조회한 시험장과 추가한 시험장의 경로 조회 시각이 다릅니다.</span>}
    </p>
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
        const marker = destinationMarker(id, destinations.indexOf(place), ranks)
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
              {departure && <span>지정 시각 운행{results[0].provider === 'MOCK' ? ' (샘플)' : ' 확인'} · <Arrival departure={departure} seconds={recommended.durationSeconds}/></span>}
              <RouteMetrics route={recommended}/>
              <span>{lines.join(' → ') || (recommended.legs.length ? '도보' : '이용 노선 정보 없음')}</span>
              <span className="route-count">경로 {routes.length}개 {open ? '접기' : '보기'}</span>
            </span>
          </button>
          {open && <>
            {routes.length > 1 && <RouteAlternatives key={filter + sort} routes={routes} selectedIndex={chosen.routeIndex}
              onSelect={index => setSelections(previous => new Map(previous).set(id, index))}/>}
            {departure && routes.length > 1 && <p className="chosen-time" aria-live="polite">선택 경로 · {minutes(chosen.durationSeconds)} · <Arrival departure={departure} seconds={chosen.durationSeconds}/></p>}
            <Details origin={origin} route={chosen} place={place}/>
          </>}
        </article>
      })}</div>
    </>}
    {excluded.length > 0 && <section className="failures"><h3><TriangleAlert size={16}/>{ordered.length ? '비교에서 제외된 목적지' : '비교 가능한 경로가 없습니다'}</h3>
      {excluded.map(r => <div key={r.id} className={selected === r.id ? 'selected-failure' : undefined}><button type="button" aria-pressed={selected === r.id} onClick={() => setSelected(r.id)}><strong>{catalog.get(r.id)?.name}</strong></button><span>{r.reason}</span></div>)}
    </section>}
    {expansion && expansion.count > 0 && <footer className="expand-venues">
      <MoreVenues {...expansion} compared={destinations.length}/>
    </footer>}
  </section>
}
