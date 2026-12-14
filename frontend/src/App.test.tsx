import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App'
import type { Result } from './transit'
import { rankDestinations } from './routeRanking'

const hongdae: Result = {
  destinationId: 'hongdae', status: 'OK', provider: 'MOCK', durationSeconds: 1220,
  transferCount: 1, walkSeconds: 100,
  legs: [{ mode: 'SUBWAY', lineName: '샘플 지하철', from: '서울역', to: '홍대입구역', durationSeconds: 1120 }],
}
const yeouido: Result = { ...hongdae, destinationId: 'yeouido', transferCount: 0, durationSeconds: 1230,
  legs: [{ mode: 'BUS', lineName: '샘플 버스', from: '서울역', to: '여의도역', durationSeconds: 1130 }] }
const failure = (id: string, status: Result['status']): Result => ({
  destinationId: id, status, provider: 'MOCK', durationSeconds: null, transferCount: null, walkSeconds: null, legs: [],
})
const respond = (results: Result[]) => new Response(JSON.stringify({results}))
afterEach(() => vi.unstubAllGlobals())

async function openManual(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button',{name:'다른 목적지 비교'}))
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'seoul')
}

it('submits the selected places once, sorts raw seconds and keeps the selected route open', async () => {
  const user = userEvent.setup()
  let finish!: (response: Response) => void
  const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve }))
  vi.stubGlobal('fetch',fetcher)
  render(<App/>)
  await openManual(user)
  await user.click(screen.getByRole('button',{name:'목적지 3 삭제'}))
  await user.click(screen.getByRole('button',{name:'경로 비교하기'}))
  expect(screen.getByRole('status')).toHaveTextContent('경로 비교 중')
  expect(screen.getByRole('button',{name:'비교 중…'})).toBeDisabled()
  expect(fetcher).toHaveBeenCalledWith('/api/route-comparisons', expect.objectContaining({method:'POST',
    body: expect.stringContaining('"id":"yeouido"')}))
  finish(respond([yeouido,hongdae]))
  await screen.findByRole('heading',{name:'비교 결과'})
  expect(screen.queryByRole('button',{name:/더 비교하기/})).toBeNull()
  const cards = () => screen.getAllByRole('article')
  expect(cards()[0]).toHaveTextContent('홍대입구역')
  await user.click(within(cards()[0]).getByRole('button'))
  const detail = () => screen.getByRole('region',{name:'홍대입구역 상세 경로'})
  expect(detail()).toHaveTextContent('서울역 → 홍대입구역')
  await user.click(screen.getByRole('button',{name:'최소 환승'}))
  expect(cards()[0]).toHaveTextContent('여의도역')
  expect(detail()).toHaveTextContent('샘플 지하철')
  await user.click(within(cards()[0]).getByRole('button'))
  expect(screen.getByRole('region',{name:'여의도역 상세 경로'})).toHaveTextContent('샘플 버스')
  expect(screen.queryByRole('region',{name:'홍대입구역 상세 경로'})).toBeNull()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('keeps successful cards usable alongside no-route and timeout statuses', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond([hongdae,failure('yeouido','NO_ROUTE'),failure('gangnam','UPSTREAM_TIMEOUT')])))
  render(<App/>)
  await openManual(user)
  await user.click(screen.getByRole('button',{name:'경로 비교하기'}))
  expect(await screen.findByText('경로 없음')).toBeVisible()
  expect(screen.getByText('응답 시간 초과')).toBeVisible()
  await user.click(within(screen.getByRole('article')).getByRole('button'))
  expect(screen.getByRole('region',{name:'홍대입구역 상세 경로'})).toBeVisible()
  const directions = screen.getByRole('link', {name:'카카오맵에서 길찾기'})
  expect(decodeURIComponent(directions.getAttribute('href')!)).toBe(
    'https://map.kakao.com/link/by/traffic/서울역,37.5559,126.9723/홍대입구역,37.5572,126.9237')

})

it('prevents duplicates, incomplete submissions and adding more than five candidates', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn()
  vi.stubGlobal('fetch',fetcher)
  render(<App/>)
  await openManual(user)
  expect(screen.queryByRole('option',{name:/샘플/})).toBeNull()
  expect(within(screen.getByLabelText('목적지 1 목록에서 선택')).getByRole('option',{name:'서울역'})).toBeDisabled()
  await user.click(screen.getByRole('button',{name:'목적지 추가'}))
  await user.click(screen.getByRole('button',{name:'목적지 추가'}))
  expect(screen.queryByRole('button',{name:'목적지 추가'})).toBeNull()
  await user.click(screen.getByRole('button',{name:'경로 비교하기'}))
  expect(screen.getByRole('alert')).toHaveTextContent('모두 선택')
  expect(fetcher).not.toHaveBeenCalled()
})

it('keeps input order on exact ties and puts missing metrics last at their tie-breaker', () => {
  const missing = {...hongdae, transferCount: null}
  const noWalk = {...hongdae, walkSeconds: null}
  const tie = {...hongdae, destinationId: 'tie'}
  for (const sort of ['duration','transfers'] as const)
    expect(rankDestinations([missing,noWalk,tie,hongdae], 'ALL', sort).ordered.map(item => item.routes[0]))
      .toEqual([tie,hongdae,noWalk,missing].map(route => ({...route, routeIndex: 0})))
})

it('labels Kakao results and displays missing details without inventing time or stop names', async () => {
  const user = userEvent.setup()
  const summary: Result = { ...yeouido, provider: 'KAKAO', transferCount: null, walkSeconds: null, legs: [] }
  const partial: Result = { ...hongdae, provider: 'KAKAO', legs: [
    { mode: 'WALK', lineName: null, from: null, to: '환승 정류장', durationSeconds: null },
  ] }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond([summary, partial])))
  render(<App/>)
  await openManual(user)
  await user.click(screen.getByRole('button',{name:'목적지 3 삭제'}))
  await user.click(screen.getByRole('button',{name:'경로 비교하기'}))
  expect(await screen.findByText('카카오맵')).toBeVisible()
  expect(screen.queryByText('샘플 경로 · 실제 교통정보가 아닙니다')).toBeNull()
  await user.click(screen.getByRole('button',{name:/여의도역.*환승 정보 없음/}))
  expect(screen.getByText('상세 구간 정보 없음')).toBeVisible()
  await user.click(screen.getByRole('button',{name:/홍대입구역.*환승/}))
  const detail = screen.getByRole('region',{name:'홍대입구역 상세 경로'})
  expect(detail).toHaveTextContent('정보 없음 → 환승 정류장')
  expect(within(detail).getByText('정보 없음',{exact:true})).toBeVisible()
})

it('compares the coordinates selected from a name search and keeps the destination label', async () => {
  const user = userEvent.setup()
  const place = {id:'kakao:42',name:'검색 장소',lng:127.021,lat:37.54}
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({places:[{...place,address:'서울 합성로'}]})))
    .mockResolvedValueOnce(respond([{...hongdae,destinationId:place.id,provider:'KAKAO'},yeouido]))
  vi.stubGlobal('fetch',fetcher)
  render(<App/>)
  await openManual(user)
  await user.click(screen.getByRole('button',{name:'목적지 3 삭제'}))
  await user.clear(screen.getByLabelText('목적지 1 검색어'))
  await user.type(screen.getByLabelText('목적지 1 검색어'),'도서관')
  await user.click(screen.getByRole('button',{name:'조회'}))
  await user.click(await screen.findByRole('button',{name:'검색 장소 서울 합성로'}))
  await user.click(screen.getByRole('button',{name:'경로 비교하기'}))
  expect(JSON.parse(fetcher.mock.calls[1][1].body).destinations[0]).toEqual(place)
  await user.click(await screen.findByRole('button',{name:/검색 장소.*샘플 지하철/}))
  expect(screen.getByRole('region',{name:'검색 장소 상세 경로'})).toBeVisible()
})

it('keeps map marker, card and failure selection in sync through sorting', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond([hongdae,yeouido,failure('gangnam','NO_ROUTE')])))
  render(<App/>)
  await openManual(user)
  await user.click(screen.getByRole('button',{name:'경로 비교하기'}))
  const marker = await screen.findByRole('button',{name:'홍대입구역 위치'})
  await user.click(marker)
  expect(screen.getByRole('region',{name:'홍대입구역 상세 경로'})).toBeVisible()
  await user.click(screen.getByRole('button',{name:'최소 환승'}))
  expect(marker).toHaveAttribute('aria-pressed','true')
  expect(marker.querySelector('text')).toHaveTextContent('2')
  expect(screen.getByRole('button',{name:'2 · 홍대입구역'})).toBeVisible()
  await user.click(screen.getByRole('button',{name:/여의도역.*샘플 버스/}))
  expect(screen.getByRole('button',{name:'여의도역 위치'})).toHaveAttribute('aria-pressed','true')
  await user.click(screen.getByRole('button',{name:'강남역 위치'}))
  expect(screen.getByRole('button',{name:'강남역'})).toHaveAttribute('aria-pressed','true')
  expect(screen.queryByRole('region',{name:'여의도역 상세 경로'})).toBeNull()
  await user.click(screen.getByRole('button',{name:'버스'}))
  expect(marker.querySelector('text')).toHaveTextContent('–')
  expect(screen.getByRole('button',{name:'1 · 여의도역'})).toBeVisible()
})

const matches = (places: object[]) => new Response(JSON.stringify({provider: 'MOCK', places}))

it('compares the chosen branch of a same-name place and invalidates edits before another POST', async () => {
  const user = userEvent.setup()
  const cafe = {id:'west',name:'샘플카페',lng:126.92,lat:37.55}
  const address = '서울 마포구 서교동 340'
  const fetcher = vi.fn()
    .mockResolvedValueOnce(matches([{...cafe,id:'east',lng:127.05,address:'서울 강남구 테헤란로'},
      {...cafe,address}]))
    .mockResolvedValueOnce(respond([hongdae,yeouido]))
  vi.stubGlobal('fetch', fetcher)
  render(<App/>)
  await openManual(user)
  const origin = screen.getByRole('textbox',{name:'출발지 검색어'})
  await user.clear(origin)
  await user.type(origin,'샘플카페{enter}')
  await user.click(await screen.findByRole('button',{name:'샘플카페 '+address}))
  expect(screen.getByText(address)).toBeVisible()
  const submit = screen.getByRole('button',{name:'경로 비교하기'})
  await user.click(submit)
  expect(JSON.parse(fetcher.mock.calls[1][1].body).origin).toEqual(cafe)
  await screen.findByRole('heading',{name:'비교 결과'})
  await user.type(origin,'2')
  await user.click(submit)
  expect(screen.queryByRole('heading',{name:'비교 결과'})).toBeNull()
  expect(screen.getByRole('alert')).toHaveTextContent('모두 선택')
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'seoul')
  await user.type(screen.getByLabelText('목적지 2 검색어'),'2')
  await user.click(submit)
  expect(screen.getByRole('alert')).toHaveTextContent('모두 선택')
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it.each([200,502])('ignores a superseded search resolving with HTTP %s', async status => {
  const user = userEvent.setup()
  let resolveOld!: (value: Response) => void
  const fetcher = vi.fn()
    .mockImplementationOnce(() => new Promise<Response>(resolve => { resolveOld = resolve }))
    .mockResolvedValueOnce(matches([{id:'new',name:'새 장소',lng:126.92,lat:37.55,address:'서울 도로'}]))
  vi.stubGlobal('fetch',fetcher)
  render(<App/>)
  await openManual(user)
  const input = screen.getByLabelText('목적지 1 검색어')
  await user.clear(input)
  await user.type(input,'이전{enter}')
  expect(screen.getByRole('status')).toHaveTextContent('검색 중')
  await user.clear(input)
  await user.type(input,'다음{enter}')
  expect(await screen.findByRole('button',{name:'새 장소 서울 도로'})).toBeVisible()
  await act(async () => resolveOld(status === 200 ? matches([]) : new Response(null,{status})))
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByRole('button',{name:'새 장소 서울 도로'})).toBeVisible()
})

it('keeps a draft on its own row after removing a sibling and distinguishes empty results from errors', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn().mockResolvedValueOnce(matches([])).mockResolvedValueOnce(new Response(null,{status:502}))
  vi.stubGlobal('fetch',fetcher)
  render(<App/>)
  await openManual(user)
  await user.clear(screen.getByLabelText('목적지 2 검색어'))
  await user.type(screen.getByLabelText('목적지 2 검색어'),'강남대로')
  await user.selectOptions(screen.getByLabelText('목적지 2 검색 유형'),'address')
  await user.click(screen.getByLabelText('목적지 1 삭제'))
  expect(screen.getByLabelText('목적지 1 검색어')).toHaveValue('강남대로')
  await user.click(screen.getByRole('button',{name:'조회'}))
  expect(await screen.findByText('검색 결과 없음')).toBeVisible()
  const url = new URL(fetcher.mock.calls[0][0], 'http://localhost')
  expect(url.searchParams.get('type')).toBe('address')
  expect(url.searchParams.get('query')).toBe('강남대로')
  await user.click(screen.getByRole('button',{name:'조회'}))
  expect(await screen.findByText('장소를 검색할 수 없습니다.')).toBeVisible()
  expect(screen.queryByText('검색 결과 없음')).toBeNull()
})

it('ranks the fastest matching routes, including access walks, without refetching', async () => {
  const user = userEvent.setup()
  const walk = {...hongdae.legs[0], mode: 'WALK' as const, lineName: null}
  const subway = {...hongdae, durationSeconds: 2400, legs: [walk, ...hongdae.legs]}
  const bus = {...hongdae, durationSeconds: 1800, legs: [...yeouido.legs, walk]}
  const mixed = {...hongdae, legs: [...hongdae.legs, ...yeouido.legs], alternatives: [bus, subway]}
  const fetcher = vi.fn().mockResolvedValue(respond([mixed, yeouido, failure('gangnam', 'UPSTREAM_TIMEOUT')]))
  vi.stubGlobal('fetch', fetcher)
  render(<App/>)
  await openManual(user)
  await user.click(screen.getByRole('button', {name:'경로 비교하기'}))
  const card = (await screen.findAllByRole('article'))[0]
  await user.click(within(card).getByRole('button'))
  await user.click(screen.getByRole('button', {name:'버스'}))
  expect(screen.getAllByRole('article')[1]).toBe(card)
  expect(card).toHaveTextContent('30분')
  expect(card).toHaveTextContent('샘플 버스')
  expect(card).not.toHaveTextContent('샘플 지하철')
  await user.click(screen.getByRole('button', {name:'지하철'}))
  expect(screen.getAllByRole('article')).toEqual([card])
  expect(card).toHaveTextContent('40분')
  expect(card).toHaveTextContent('샘플 지하철')
  expect(screen.getByText('조건에 맞는 경로 없음')).toBeVisible()
  expect(screen.getByText('응답 시간 초과')).toBeVisible()
  await user.click(screen.getByRole('button', {name:'전체'}))
  expect(screen.getAllByRole('article')[0]).toBe(card)
  expect(card).toHaveTextContent('샘플 지하철 → 샘플 버스')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('requires a transit leg for a single-mode filter and allows restoring all results', async () => {
  const user = userEvent.setup()
  const walking = {...hongdae, legs: [{...hongdae.legs[0], mode: 'WALK' as const}]}
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond([walking, {...yeouido, legs: []}])))
  render(<App/>)
  await openManual(user)
  await user.click(screen.getByRole('button', {name:'경로 비교하기'}))
  await user.click(await screen.findByRole('button', {name:'버스'}))
  expect(screen.queryByRole('article')).toBeNull()
  expect(screen.getAllByText('조건에 맞는 경로 없음')).toHaveLength(2)
  await user.click(screen.getByRole('button', {name:'전체'}))
  expect(screen.getAllByRole('article')).toHaveLength(2)
})

it('compares nearby 2026 history venues from the selected origin and restores manual choices', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn((_url, init) => {
    const {destinations} = JSON.parse(init.body)
    return Promise.resolve(respond([
      {...hongdae, destinationId:destinations[0].id, durationSeconds:2400},
      {...yeouido, destinationId:destinations[1].id, durationSeconds:1900},
      failure(destinations[2].id, 'UPSTREAM_TIMEOUT'),
    ]))
  })
  vi.stubGlobal('fetch', fetcher)
  render(<App/>)
  await openManual(user)
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'), 'yongsan')
  await user.selectOptions(screen.getByLabelText('목적지 1 목록에서 선택'), 'sindorim')
  await user.click(screen.getByRole('button',{name:'시험장 비교'}))
  await user.selectOptions(screen.getByLabelText('시험 종류'), 'history')
  expect(fetcher).not.toHaveBeenCalled()
  expect(screen.getByText(/2027년에는 시험장이 달라질 수 있습니다/)).toBeVisible()
  await user.click(screen.getByRole('button', {name:'시험장 경로 비교하기'}))
  const payload = JSON.parse(fetcher.mock.calls[0][1].body)
  expect(payload.origin.id).toBe('yongsan')
  expect(payload.destinations).toHaveLength(5)
  expect(new Set(payload.destinations.map((p:{lat:number;lng:number})=>p.lat+','+p.lng)).size).toBe(5)
  expect(await screen.findByRole('heading', {name:'한국사능력검정시험 시험장 비교 결과'})).toBeVisible()
  expect(screen.getAllByRole('article')[0]).toHaveTextContent(payload.destinations[1].name)
  expect(screen.getByText('응답 시간 초과')).toBeVisible()
  await user.click(screen.getByRole('button',{name:'다른 목적지 비교'}))
  expect(screen.queryByRole('region',{name:'비교 결과'})).toBeNull()
  expect(screen.getByLabelText('목적지 1 검색어')).toHaveValue('신도림역')
  expect(screen.getByLabelText('출발지 검색어')).toHaveValue('용산역')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('preserves history exam halls at a shared address and prevents duplicate destinations', async () => {
  const user = userEvent.setup()
  render(<App/>)
  await user.selectOptions(screen.getByLabelText('시험 종류'),'history')
  await user.selectOptions(screen.getByLabelText('시험장 지역'),'대구')
  const second = screen.getByRole('checkbox',{name:/대구공업대학교.*2호관/})
  const sixth = screen.getByRole('checkbox',{name:/대구공업대학교.*6호관/})
  expect(sixth).toHaveAccessibleName(/기본/)
  await user.click(second)
  expect(second).toBeChecked()
  expect(sixth).toBeDisabled()
  await user.click(second)
  expect(sixth).toBeEnabled()
  await user.click(sixth)
  await user.click(screen.getByRole('button',{name:'다른 목적지 비교'}))
  await user.click(screen.getByRole('button',{name:'시험장 비교'}))
  expect(screen.getByLabelText('시험 종류')).toHaveValue('history')
  expect(screen.getByLabelText('시험장 지역')).toHaveValue('대구')
  expect(screen.getByRole('checkbox',{name:/대구공업대학교.*6호관/})).toBeChecked()
  await user.selectOptions(screen.getByLabelText('시험장 지역'),'서울')
  expect(screen.queryByRole('checkbox',{name:/6호관/})).toBeNull()
  expect(screen.getByRole('checkbox',{name:/강신중학교/})).not.toBeChecked()
  expect(screen.queryByText('마곡하늬중학교')).toBeNull()
})

it.each(['success','failure'])('isolates a late %s while the new menu is comparing', async outcome => {
  const user = userEvent.setup()
  let finishExam!: (response: Response) => void
  let finishManual!: (response: Response) => void
  const fetcher = vi.fn()
    .mockImplementationOnce(() => new Promise<Response>(resolve => {finishExam = resolve}))
    .mockImplementationOnce(() => new Promise<Response>(resolve => {finishManual = resolve}))
  vi.stubGlobal('fetch', fetcher)
  render(<App/>)
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'seoul')
  await user.click(screen.getByRole('button',{name:'시험장 경로 비교하기'}))
  await user.click(screen.getByRole('button',{name:'다른 목적지 비교'}))
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByLabelText('출발지 검색어')).toHaveValue('서울역')
  await user.click(screen.getByRole('button',{name:'경로 비교하기'}))
  await act(async () => finishExam(outcome === 'success' ? respond([hongdae]) : new Response(null,{status:502})))
  expect(screen.getByRole('status')).toHaveTextContent('경로 비교 중')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByRole('article')).toBeNull()
  expect(fetcher).toHaveBeenCalledTimes(2)
  await act(async () => finishManual(respond([yeouido])))
  expect(screen.getByRole('article')).toHaveTextContent('여의도역')
})

it('invalidates queued focus when switching menus after a successful comparison', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond([])))
  const focusFrames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (fn:FrameRequestCallback) => focusFrames.push(fn))
  render(<App/>)
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'seoul')
  await user.click(screen.getByRole('button',{name:'시험장 경로 비교하기'}))
  await screen.findByRole('heading',{name:'컴퓨터활용능력 1급 필기 시험장 비교 결과'})
  const menu = screen.getByRole('button',{name:'다른 목적지 비교'})
  await user.click(menu)
  expect(focusFrames.length).toBeGreaterThan(0)
  for (const frame of focusFrames) frame(0)
  expect(menu).toHaveFocus()
  expect(menu).toHaveAttribute('aria-current','page')
})

const directBus = {
  durationSeconds: 2100, transferCount: 0, walkSeconds: 240,
  legs: [{ ...yeouido.legs[0], lineName: '직통 300번', to: '직통 하차장' }],
}
const multi: Result = {
  ...hongdae, durationSeconds: 1800, transferCount: 2, walkSeconds: 300,
  alternatives: [directBus, {
    ...directBus, durationSeconds: 2400, transferCount: 1, walkSeconds: 0,
    legs: [{ ...yeouido.legs[0], lineName: '마을 5번', to: '공원 입구' }],
  }],
}
const other: Result = {...yeouido, durationSeconds: 1920, transferCount: 1, walkSeconds: 60}
const routeOptions = () => within(screen.getByRole('group', {name:'경로 선택'}))
const hongdaeDetails = () => screen.getByRole('region', {name:'홍대입구역 상세 경로'})

async function compareManualRoutes() {
  const user = userEvent.setup()
  const fetcher = vi.fn((_url, init) => {
    const { destinations } = JSON.parse(init.body)
    return Promise.resolve(respond([multi, other, failure(destinations[2].id, 'NO_ROUTE')]))
  })
  vi.stubGlobal('fetch', fetcher)
  render(<App/>)
  await openManual(user)
  const submit = screen.getByRole('button', {name:'경로 비교하기'})
  await user.click(submit)
  const card = await screen.findByRole('button', {name:/홍대입구역.*경로 3개/})
  const marker = screen.getByRole('button', {name:'홍대입구역 위치'})
  return { user, fetcher, submit, card, marker }
}

it('opens every route by keyboard, remembers manual details across markers and keeps the recommendation and rank', async () => {
  const { user, card, marker, fetcher } = await compareManualRoutes()
  expect(card).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('group', {name:'경로 선택'})).toBeNull()
  card.focus()
  await user.keyboard('{Enter}')
  expect(card).toHaveAttribute('aria-expanded', 'true')
  expect(routeOptions().getAllByRole('button')).toHaveLength(3)
  expect(routeOptions().getByRole('button', {pressed:true})).toHaveTextContent('최단 시간')
  const direct = routeOptions().getByRole('button', {name:/직통 300번/})
  expect(direct).toHaveTextContent('최소 환승')
  expect(hongdaeDetails()).toHaveTextContent('샘플 지하철')
  direct.focus()
  await user.keyboard(' ')
  expect(direct).toHaveAttribute('aria-pressed', 'true')
  expect(direct).toHaveTextContent('선택됨')
  expect(hongdaeDetails()).toHaveTextContent('직통 하차장')
  expect(card).toHaveTextContent('30분')
  expect(card).toHaveTextContent('샘플 지하철')
  expect(screen.getAllByRole('article')[0]).toContainElement(card)
  expect(marker.querySelector('text')).toHaveTextContent('1')
  expect(decodeURIComponent(within(hongdaeDetails()).getByRole('link').getAttribute('href')!))
    .toBe('https://map.kakao.com/link/by/traffic/서울역,37.5559,126.9723/홍대입구역,37.5572,126.9237')
  await user.click(screen.getByRole('button', {name:/여의도역.*경로 1개/}))
  expect(card).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('group', {name:'경로 선택'})).toBeNull()
  expect(screen.getByRole('region', {name:'여의도역 상세 경로'})).toHaveTextContent('샘플 버스')
  await user.click(marker)
  expect(routeOptions().getByRole('button', {pressed:true})).toHaveTextContent('직통 300번')
  expect(hongdaeDetails()).toHaveTextContent('직통 하차장')
  await user.click(card)
  expect(screen.queryByRole('group', {name:'경로 선택'})).toBeNull()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('recommends within destinations before ordering cards, recomputes filtered badges and resets manual choices', async () => {
  const { user, card, marker, fetcher } = await compareManualRoutes()
  await user.click(card)
  await user.click(routeOptions().getByRole('button', {name:/마을 5번/}))
  await user.click(screen.getByRole('button', {name:'최소 환승'}))
  expect(card).toHaveTextContent('35분')
  expect(screen.getAllByRole('article')[0]).toContainElement(card)
  expect(hongdaeDetails()).toHaveTextContent('직통 하차장')
  expect(routeOptions().getAllByRole('button')[0]).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByRole('button', {name:'최소 도보'}))
  expect(card).toHaveTextContent('도보 0분')
  expect(hongdaeDetails()).toHaveTextContent('공원 입구')
  await user.click(routeOptions().getByRole('button', {name:/직통 300번/}))
  await user.click(screen.getByRole('button', {name:'버스'}))
  expect(card).toHaveTextContent('경로 2개')
  expect(routeOptions().getAllByRole('button')).toHaveLength(2)
  const direct = routeOptions().getByRole('button', {name:/직통 300번/})
  expect(direct).toHaveTextContent('최단 시간')
  expect(direct).toHaveTextContent('최소 환승')
  expect(hongdaeDetails()).toHaveTextContent('공원 입구')
  await user.click(screen.getByRole('button', {name:'최단 시간'}))
  expect(screen.getAllByRole('article')[1]).toContainElement(card)
  expect(marker.querySelector('text')).toHaveTextContent('2')
  expect(card).toHaveTextContent('35분')
  expect(hongdaeDetails()).toHaveTextContent('직통 하차장')
  await user.click(screen.getByRole('button', {name:'지하철'}))
  expect(card).toHaveTextContent('경로 1개')
  expect(screen.queryByRole('group', {name:'경로 선택'})).toBeNull()
  expect(hongdaeDetails()).toHaveTextContent('샘플 지하철')
  expect(screen.getByText('조건에 맞는 경로 없음')).toBeVisible()
  expect(screen.getByText('경로 없음')).toBeVisible()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('shows shared badges for tied values, skips missing metrics and selects tied routes independently', async () => {
  const user = userEvent.setup()
  const tied = {...multi, transferCount: null, walkSeconds: 0}
  const alternative = {...tied, legs: directBus.legs, alternatives: []}
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond([{...tied, alternatives:[alternative]}, other])))
  render(<App/>)
  await openManual(user)
  await user.click(screen.getByRole('button', {name:'경로 비교하기'}))
  await user.click(await screen.findByRole('button', {name:'홍대입구역 위치'}))
  expect(routeOptions().getAllByText('최단 시간')).toHaveLength(2)
  expect(routeOptions().getAllByText('최소 도보')).toHaveLength(2)
  expect(routeOptions().queryByText('최소 환승')).toBeNull()
  await user.click(routeOptions().getAllByRole('button')[1])
  expect(hongdaeDetails()).toHaveTextContent('직통 하차장')
})

it('clears selected alternatives on a fresh response and on origin or destination edits', async () => {
  const { user, card, submit, fetcher } = await compareManualRoutes()
  await user.click(card)
  await user.click(routeOptions().getByRole('button', {name:/직통 300번/}))
  await user.click(submit)
  await user.click(await screen.findByRole('button', {name:'홍대입구역 위치'}))
  expect(hongdaeDetails()).toHaveTextContent('샘플 지하철')
  for (const field of ['출발지', '목적지 3']) {
    await user.click(routeOptions().getByRole('button', {name:/직통 300번/}))
    await user.selectOptions(screen.getByLabelText(field + ' 목록에서 선택'), field === '출발지' ? 'yongsan' : 'sindorim')
    expect(screen.queryByRole('region', {name:'비교 결과'})).toBeNull()
    await user.click(submit)
    await user.click(await screen.findByRole('button', {name:'홍대입구역 위치'}))
    expect(hongdaeDetails()).toHaveTextContent('샘플 지하철')
  }
  expect(fetcher).toHaveBeenCalledTimes(4)
})

it('keeps all failed destinations available on the map without suggesting a route', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond([
    failure('hongdae','UPSTREAM_TIMEOUT'), failure('yeouido','RATE_LIMITED'), failure('gangnam','UPSTREAM_ERROR'),
  ])))
  render(<App/>)
  await openManual(user)
  await user.click(screen.getByRole('button', {name:'경로 비교하기'}))
  expect(await screen.findByText('비교 가능한 경로가 없습니다')).toBeVisible()
  expect(screen.queryByRole('article')).toBeNull()
  expect(screen.getByText('조회 한도 초과')).toBeVisible()
  expect(screen.getByText('경로 제공자 오류')).toBeVisible()
  await user.click(screen.getByRole('button', {name:'홍대입구역 위치'}))
  expect(screen.getByRole('button', {name:'홍대입구역'})).toHaveAttribute('aria-pressed', 'true')
})

it.each(['chamber', 'engineer', 'history'])('shares the multiple-route controls with %s exam comparisons', async exam => {
  const user = userEvent.setup()
  const fetcher = vi.fn((_url, init) => {
    const { destinations } = JSON.parse(init.body)
    return Promise.resolve(respond(destinations.map(({id}: {id:string}) => ({ ...multi, destinationId:id }))))
  })
  vi.stubGlobal('fetch', fetcher)
  render(<App/>)
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'), 'seoul')
  await user.selectOptions(screen.getByLabelText('시험 종류'), exam)
  await user.click(screen.getByRole('button', {name:'시험장 경로 비교하기'}))
  const first = (await screen.findAllByRole('article'))[0]
  await user.click(within(first).getByRole('button'))
  await user.click(routeOptions().getByRole('button', {name:/직통 300번/}))
  expect(within(first).getByRole('region')).toHaveTextContent('직통 하차장')
  await user.click(screen.getByRole('button', {name:'최소 도보'}))
  expect(within(first).getByRole('region')).toHaveTextContent('공원 입구')
  expect(fetcher).toHaveBeenCalledTimes(1)
  await user.selectOptions(screen.getByLabelText('시험 종류'), exam === 'history' ? 'chamber' : 'history')
  expect(screen.queryByRole('region', {name:'비교 결과'})).toBeNull()
})
