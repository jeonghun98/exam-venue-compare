import { ArrowRight, BusFront, Check, Footprints, Route, TrainFront } from 'lucide-react'
import { routeMinimums, type IndexedRoute } from './routeRanking'
import { minutes, type Leg, type Place, type RouteSummary } from './transit'

const modes = { WALK: ['도보', Footprints], SUBWAY: ['지하철', TrainFront], BUS: ['버스', BusFront] } as const

export function RouteMetrics({ route }: { route: RouteSummary }) {
  return <span>환승 {route.transferCount === null ? '정보 없음' : route.transferCount + '회'} · 도보 {minutes(route.walkSeconds)}</span>
}

function Journey({ legs }: { legs: Leg[] }) {
  if (!legs.length) return <span>이용 노선 정보 없음</span>
  return <span className="journey">{legs.map((leg, index) => {
    const [label, Icon] = modes[leg.mode]
    return <span key={index}>
      {index > 0 && <ArrowRight size={13} aria-hidden/>}
      <Icon size={15} className={leg.mode} aria-hidden/>
      <span>{leg.lineName ? <><span className="sr">{label} </span>{leg.lineName}</> : label}</span>
    </span>
  })}</span>
}

export function RouteAlternatives({ routes, selectedIndex, onSelect }: {
  routes: IndexedRoute[]
  selectedIndex: number
  onSelect: (routeIndex: number) => void
}) {
  const best = routeMinimums(routes)
  return <div className="route-options" role="group" aria-label="경로 선택">
    {routes.map(route => {
      const selected = route.routeIndex === selectedIndex
      return <button key={route.routeIndex} type="button" aria-pressed={selected}
        onClick={() => onSelect(route.routeIndex)}>
        <span className="route-totals">
          <strong>{minutes(route.durationSeconds)}</strong>
          <RouteMetrics route={route}/>
          {selected && <span className="route-selected"><Check size={14}/>선택됨</span>}
        </span>
        <Journey legs={route.legs}/>
        <span className="route-badges">
          {route.durationSeconds === best.durationSeconds && <span>최단 시간</span>}
          {route.transferCount === best.transferCount && <span>최소 환승</span>}
          {route.walkSeconds === best.walkSeconds && <span>최소 도보</span>}
        </span>
      </button>
    })}
  </div>
}

function mapPoint(place: Place) {
  return `${encodeURIComponent(place.name)},${place.lat},${place.lng}`
}

export function Details({ route, origin, place }: { route: RouteSummary; origin: Place; place: Place }) {
  return <section className="detail" aria-label={place.name + ' 상세 경로'}>
    <h3><Route size={16}/> 상세 경로</h3>
    {route.legs.length === 0 && <p>상세 구간 정보 없음</p>}
    <ol>{route.legs.map((leg, index) => {
      const [label, Icon] = modes[leg.mode]
      return <li key={index}><span className={'leg-icon ' + leg.mode}><Icon size={16}/></span>
        <div><strong>{leg.lineName ?? label}</strong><p>{leg.from ?? '정보 없음'} → {leg.to ?? '정보 없음'}</p></div>
        <span>{minutes(leg.durationSeconds)}</span>
      </li>
    })}</ol>
    <a className="map-link" href={`https://map.kakao.com/link/by/traffic/${mapPoint(origin)}/${mapPoint(place)}`}
      target="_blank" rel="noopener noreferrer">카카오맵에서 길찾기</a>
  </section>
}
