import { useMemo, useRef, useState, type FormEvent } from 'react'
import { FlaskConical, Info, LoaderCircle, MapPin, Plus, Search, TrainFront, Waypoints } from 'lucide-react'
import { DepartureFields, type Departure } from './DepartureFields'
import { colors } from './destinationMarkers'
import { Network } from './Network'
import { Results, type ExpansionState } from './Results'
import { historyVenues, historyVenueSource, nearestHistoryVenues } from './historyVenues'
import { EngineerVenues, nearestVenues } from './EngineerVenues'
import { ExamVenuePicker, type VenueSelection } from './ExamVenuePicker'
import { PlacePicker } from './PlacePicker'
import { ChamberVenues, initialDirectory, nearestWrittenVenues } from './ChamberVenues'
import { compare, places, type Place, type Result } from './transit'

const batchSize = 5
const maxCandidates = batchSize * 2

interface Comparison {
  departureAt?: string
  destinations: Place[]
  results: Result[]
  expansion: ExpansionState
}

export default function App() {
  const [origin, setOrigin] = useState<Place | null>(null)
  const [destinations, setDestinations] = useState(() => places.slice(1,4).map((place, key) => ({ key, place: place as Place | null })))
  const nextRow = useRef(destinations.length)
  const [menu, setMenu] = useState<'exam' | 'manual'>('exam')
  const [departure, setDeparture] = useState<Departure>({enabled:false,date:'',time:''})
  const flag = import.meta.env.VITE_DEPARTURE_ENABLED
  const showDeparture = menu === 'exam' && (flag === 'true' || (flag === undefined && import.meta.env.DEV))
  const [exam, setExam] = useState('chamber')
  const [directory, setDirectory] = useState(initialDirectory)
  const mode = menu === 'exam' ? exam : 'manual'
  const historyExam = mode === 'history'
  const engineerExam = mode === 'engineer'
  const chamberExam = mode === 'chamber'
  const [grade, setGrade] = useState(1)
  const writtenPlaces = useMemo(() => chamberExam ? nearestWrittenVenues(origin, grade, maxCandidates) : [], [chamberExam, origin, grade])
  const [region, setRegion] = useState('')
  const nearest = useMemo(() => {
    if (region) return []
    if (historyExam) return nearestHistoryVenues(origin, maxCandidates)
    return engineerExam ? nearestVenues(origin, maxCandidates) : []
  }, [historyExam, engineerExam, region, origin])
  const [venueSelection, setVenueSelection] = useState<VenueSelection[]>([])
  const examPlaces = useMemo(() => venueSelection.flatMap(row => row.place ? [{...row.place, name: row.venue.name}] : []), [venueSelection])
  const manualPlaces = useMemo(() => destinations.map(row => row.place).filter((p): p is Place => p !== null), [destinations])
  const automatic = menu === 'exam' && !region
  const candidates = chamberExam ? writtenPlaces : nearest
  const initial = useMemo(() => candidates.slice(0, batchSize), [candidates])
  const chosen = automatic ? initial : menu === 'exam' ? examPlaces : manualPlaces
  // A failed route still occupies its original position in the distance order.
  const additional = candidates.slice(batchSize)
  const expectedCount = mode === 'manual' ? destinations.length
    : (historyExam || engineerExam) && region ? venueSelection.length : chosen.length
  const catalog = new Map((origin ? [origin, ...chosen] : chosen).map(p => [p.id,p]))
  const [comparison, setComparison] = useState<Comparison | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const provider = comparison?.results[0]?.provider
  const modeLabel = provider === 'TMAP' ? 'TMAP' : provider === 'KAKAO' ? '카카오맵' : provider === 'MOCK' ? '샘플 모드' : '장소 선택'
  const notice = provider === 'TMAP' ? 'TMAP 경로 · 지정 시각 운행 여부와 일반 예상 이동시간을 표시합니다' : provider === 'KAKAO' ? '카카오맵 경로 · 조회 시점의 예상 소요 시간입니다'
    : provider === 'MOCK' ? '샘플 경로 · 실제 교통정보가 아닙니다' : '장소명이나 주소를 입력한 뒤 검색 결과에서 장소를 선택하세요.'
  const output = useRef<HTMLDivElement>(null)
  const generation = useRef(0)
  const pending = useRef(false)
  const expansionRequested = useRef(false)
  const reset = () => {
    generation.current++
    pending.current = false
    expansionRequested.current = false
    setLoading(false)
    setComparison(null)
    setError('')
  }
  function switchMenu(next: typeof menu) {
    if (next === menu) return
    reset()
    setMenu(next)
  }
  const edit = (next: typeof destinations) => { reset(); setDestinations(next) }
  const examPicker = {origin, nearest:nearest.slice(0, batchSize), region, selection: venueSelection,
    onRegion: (value: string) => {reset(); setRegion(value); setVenueSelection([])},
    onChange: (rows: VenueSelection[]) => {reset(); setVenueSelection(rows)}}
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (pending.current) return
    const from = origin
    const to = chosen
    if (menu === 'exam' && !from) {
      setError('출발지를 선택해 주세요.')
      return
    }
    if (from && to.some(p => p.id === from.id || (p.lng === from.lng && p.lat === from.lat))) {
      setError('출발지가 후보 목적지와 같습니다. 다른 출발지를 선택해 주세요.')
      return
    }
    if (chamberExam && from && to.length < 2) {
      setError('비교할 수 있는 필기 시험장이 2곳 미만입니다.')
      return
    }
    if (!from || to.length !== expectedCount || to.length < 2 || to.length > 5 ||
      catalog.size !== expectedCount+1) {
      setError(engineerExam || historyExam ? '출발지와 시험장 2~5곳을 선택하고 각 시험장의 위치를 확인해 주세요.' : '출발지와 서로 다른 후보 목적지 2~5곳을 모두 선택해 주세요.')
      return
    }
    let departureAt
    if (showDeparture && departure.enabled) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(departure.date) || !/^\d{2}:\d{2}$/.test(departure.time)) {
        setError('시험일과 출발시간을 정확히 입력해 주세요.')
        return
      }
      departureAt = departure.date + 'T' + departure.time + ':00+09:00'
      if (!(Date.parse(departureAt) > Date.now())) {
        setError('현재보다 늦은 출발시간을 선택해 주세요. (한국 시간 기준)')
        return
      }
    }
    reset()
    const request = generation.current
    pending.current = true
    setLoading(true)
    try {
      const response = await compare(from, to, departureAt)
      if (request !== generation.current) return
      setComparison({departureAt, destinations:to, results:response, expansion:'ready'})
      requestAnimationFrame(() => {
        if (request === generation.current) output.current?.focus()
      })
    } catch (err) {
      if (request !== generation.current) return
      setError(err instanceof TypeError ? '비교 서버에 연결할 수 없습니다. 다시 시도해 주세요.' : err instanceof Error ? err.message : '경로를 조회할 수 없습니다.')
    } finally {
      if (request === generation.current) {
        pending.current = false
        setLoading(false)
      }
    }
  }
  async function expand() {
    if (!automatic || !comparison || !origin || expansionRequested.current || additional.length < 2) return
    expansionRequested.current = true
    const request = generation.current
    setComparison({...comparison, expansion:'loading'})
    try {
      const response = await compare(origin, additional, comparison.departureAt)
      if (request !== generation.current) return
      const byId = new Map(response.map(row => [row.destinationId, row]))
      if (comparison.departureAt && response.some(row => row.provider !== comparison.results[0].provider)) {
        throw new Error('Departure provider changed')
      }
      if (response.length !== additional.length || additional.some(place => !byId.has(place.id))) {
        throw new Error('Incomplete comparison')
      }
      // Preserve distance order as the final tie-breaker, even for shuffled responses.
      const destinations = [...comparison.destinations, ...additional]
      for (const row of comparison.results) byId.set(row.destinationId, row)
      const results = destinations.flatMap(place => byId.get(place.id) ?? [])
      setComparison({...comparison, destinations, results, expansion:'complete'})
    } catch {
      if (request === generation.current) setComparison({...comparison, expansion:'failed'})
    }
  }
  return <>
    <header className="top"><div className="wrap top-inner">
      <span className="brand"><span className="logo"><Waypoints size={23}/></span>시험장까지</span>
      <nav className="main-menu" aria-label="비교 메뉴">
        <button type="button" aria-current={menu === 'exam' ? 'page' : undefined} onClick={() => switchMenu('exam')}>시험장 비교</button>
        <button type="button" aria-current={menu === 'manual' ? 'page' : undefined} onClick={() => switchMenu('manual')}>다른 목적지 비교</button>
      </nav>
      <span className="sample">{provider === 'KAKAO' || provider === 'TMAP' ? <MapPin size={14}/> : <FlaskConical size={14}/>} {modeLabel}</span>
    </div></header>
    <main className="wrap"><div className="intro">
      <div className="intro-symbol"><TrainFront size={19}/><span>대중교통</span></div>
      <h1>{menu === 'exam' ? '시험장 비교' : '다른 목적지 비교'}</h1>
      <p>{menu === 'exam' ? '출발지에서 시험장까지 대중교통 소요 시간과 환승 횟수를 비교하세요.' : '한 출발지에서 여러 목적지까지, 소요 시간과 환승을 비교하세요.'}</p>
    </div>
    <div className="workspace"><form onSubmit={submit} className="form panel" noValidate>
      <div className="form-title"><span className="title-icon"><Waypoints size={19}/></span><h2>경로 설정</h2></div>
      <fieldset disabled={loading}><legend className="sr">비교할 장소</legend>
        <div className="field-label">출발지</div>
        <PlacePicker key={menu} label="출발지" value={origin} blocked={chosen} onChange={id => {reset(); setOrigin(id)}}/>
        <div className="dest-block">
          {menu === 'exam' && <>
            <label htmlFor="destination-mode" className="field-label">시험 종류</label>
            <select id="destination-mode" className="destination-mode" value={exam}
              onChange={event => {reset(); setExam(event.target.value); setDirectory(initialDirectory); setRegion(''); setGrade(1); setVenueSelection([])}}>
              <option value="chamber">컴퓨터활용능력 필기</option>
              <option value="history">한국사능력검정시험</option>
              <option value="engineer">기사시험필기</option>
            </select>
          </>}
          {historyExam && <>
            <p className="exam-source">2026년 한국사능력검정시험 시험장 목록입니다. 2027년에는 시험장이 달라질 수 있습니다. 응시할 회차의 시험장은 <a href={historyVenueSource} target="_blank" rel="noopener noreferrer">공식 시험장 현황</a>에서 확인하세요.</p>
            <ExamVenuePicker {...examPicker} venues={historyVenues} label="시험장 지역"/>
          </>}
          {engineerExam && <EngineerVenues {...examPicker}/>}
          {chamberExam && <ChamberVenues directory={directory} onDirectory={setDirectory} grade={grade} onGrade={value => {reset(); setGrade(value)}} nearest={initial} origin={origin}/>}
          {menu === 'manual' && <div>
            <div className="field-label">후보 목적지 <small>{destinations.length} / 5</small></div>
            <div className="fields">{destinations.map(({key, place},i) => <PlacePicker key={key} label={'목적지 '+(i+1)} value={place} blocked={[...catalog.values()].filter(p => p !== place)} color={colors[i]}
              removable={destinations.length > 2 ? () => edit(destinations.filter((_,index) => index !== i)) : undefined}
              onChange={value => edit(destinations.map((v,index) => index === i ? {key, place: value} : v))}/>)}</div>
            {destinations.length < 5 && <button type="button" className="add" onClick={() => edit([...destinations,{key: nextRow.current++, place: null}])}><Plus size={15}/> 목적지 추가</button>}
          </div>}
        </div>
      </fieldset>
      {showDeparture && <DepartureFields value={departure} onChange={value => {reset(); setDeparture(value)}}/>}
      <button className="submit" type="submit" disabled={loading}>{loading ? <LoaderCircle className="spin" size={18}/> : <Search size={18}/>} {loading ? '비교 중…' : menu === 'exam' ? '시험장 경로 비교하기' : '경로 비교하기'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
    <div className="output" ref={output} tabIndex={-1}>
      {loading ? <section role="status" className="panel waiting"><LoaderCircle className="spin" size={32}/><h2>경로 비교 중</h2><p>목적지별 대중교통 경로를 조회하고 있습니다.</p></section>
        : comparison && origin ? <Results title={chamberExam ? `컴퓨터활용능력 ${grade}급 필기 시험장 비교 결과` : historyExam ? '한국사능력검정시험 시험장 비교 결과' : engineerExam ? '기사시험필기 시험장 비교 결과' : '비교 결과'}
          results={comparison.results} origin={origin} destinations={comparison.destinations}
          expansion={automatic ? {state:comparison.expansion, count:additional.length, onExpand:expand} : undefined}/>
        : origin ? <Network origin={origin} destinations={chosen}/> : <section className="panel waiting"><MapPin size={28}/><h2>출발지를 선택해 주세요</h2></section>}
    </div></div>
    <p className="notice"><Info size={15}/> {notice}</p>
    </main>
  </>
}
