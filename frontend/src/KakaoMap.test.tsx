import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  document.querySelectorAll('script[src*="dapi.kakao.com"]').forEach(script => script.remove())
})

function setupMaps() {
  vi.stubEnv('VITE_KAKAO_MAP_JS_KEY', 'test-browser-key')
  const sets = vi.fn()
  const remove = vi.fn()
  class LatLng {
    constructor(readonly lat: number, readonly lng: number) {}
  }
  class LatLngBounds {
    points: LatLng[] = []
    extend(p: LatLng) { this.points.push(p) }
  }
  class MapView {
    constructor(readonly canvas: HTMLElement) {}
    setBounds(bounds: LatLngBounds) { sets(bounds.points) }
    relayout() {}
  }
  class CustomOverlay {
    constructor(readonly options: {map: MapView; content: HTMLElement}) {
      options.map.canvas.append(options.content)
    }
    setMap() { remove(); this.options.content.remove() }
    setZIndex() {}
  }
  const install = () => vi.stubGlobal('kakao', {maps: {load: (ready: () => void) => ready(), LatLng, LatLngBounds, Map: MapView, CustomOverlay}})
  return {sets, remove, LatLng, install}
}

it('shares the SDK across views, fits selected coordinates and synchronizes overlays without new requests', async () => {
  const user = userEvent.setup()
  const {sets, remove, LatLng, install} = setupMaps()
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    results: ['hongdae','yeouido','gangnam'].map((id, index) => ({
      destinationId: id, provider: 'MOCK', status: index === 2 ? 'NO_ROUTE' : 'OK',
      durationSeconds: 900 - index, transferCount: index, walkSeconds: 0, legs: [],
    })),
  })))
  vi.stubGlobal('fetch', fetcher)
  const {unmount} = render(<StrictMode><App/></StrictMode>)
  await user.click(screen.getByRole('button',{name:'다른 목적지 비교'}))
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'seoul')
  const script = document.querySelector<HTMLScriptElement>('script[src^="https://dapi.kakao.com/"]')!
  expect(new URL(script.src).searchParams.get('autoload')).toBe('false')
  install()
  await act(async () => { script.dispatchEvent(new Event('load')) })
  expect(sets).toHaveBeenLastCalledWith([
    new LatLng(37.5559,126.9723), new LatLng(37.5572,126.9237),
    new LatLng(37.5216,126.9244), new LatLng(37.4979,127.0276),
  ])
  await user.click(screen.getByRole('button',{name:'경로 비교하기'}))
  const map = within(await screen.findByLabelText('카카오 배경지도'))
  const marker = await map.findByRole('button',{name:'홍대입구역 위치'})
  const hongdaeRank = () => within(screen.getByRole('button',{name:/홍대입구역.*환승/})).getByText(/^[12]$/)
  expect(marker).toHaveTextContent(/^2$/)
  expect(marker.style.color).toBe(hongdaeRank().style.color)
  expect(map.getByRole('button',{name:'강남역 위치'})).toHaveTextContent('–')
  expect(screen.getByRole('button',{name:'2 · 홍대입구역'})).toBeVisible()
  await user.click(marker)
  expect(screen.getByRole('region',{name:'홍대입구역 상세 경로'})).toBeVisible()
  await user.click(screen.getByRole('button',{name:'최소 환승'}))
  expect(marker).toHaveAttribute('aria-pressed','true')
  expect(marker).toHaveTextContent(/^1$/)
  expect(hongdaeRank()).toHaveTextContent(/^1$/)
  expect(marker.style.color).toBe(hongdaeRank().style.color)
  await user.click(screen.getByRole('button',{name:/여의도역.*환승/}))
  expect(map.getByRole('button',{name:'여의도역 위치'})).toHaveAttribute('aria-pressed','true')
  await user.click(map.getByRole('button',{name:'강남역 위치'}))
  expect(screen.getByRole('button',{name:'강남역'})).toHaveAttribute('aria-pressed','true')
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(document.querySelectorAll('script[src*="dapi.kakao.com"]')).toHaveLength(1)
  expect(remove).toHaveBeenCalledTimes(4)
  const input = screen.getByLabelText('목적지 2 검색어')
  await user.clear(input)
  await screen.findByRole('img',{name:'홍대입구역 위치'})
  const fitsAfterEdit = sets.mock.calls.length
  await user.type(input, '도서관')
  expect(sets).toHaveBeenCalledTimes(fitsAfterEdit)
  expect(sets).toHaveBeenLastCalledWith([
    new LatLng(37.5559,126.9723), new LatLng(37.5572,126.9237), new LatLng(37.4979,127.0276),
  ])
  unmount()
  expect(remove).toHaveBeenCalledTimes(11)
})

it('fits all ten exam destinations and keeps the two-digit overlay in sync with its card', async () => {
  // Isolate the SDK promise from the previous test's map instances.
  vi.resetModules()
  const {default:ExamApp} = await import('./App')
  const user = userEvent.setup()
  const {install, sets} = setupMaps()
  install()
  const fetcher = vi.fn((_url, init) => {
    const {destinations} = JSON.parse(init.body)
    return Promise.resolve(new Response(JSON.stringify({
      results:destinations.map(({id}:{id:string}) => ({
        destinationId:id, provider:'MOCK', status:'OK', durationSeconds:600, transferCount:0, walkSeconds:0, legs:[],
      })),
    })))
  })
  vi.stubGlobal('fetch',fetcher)
  render(<ExamApp/>)
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'seoul')
  await user.click(screen.getByRole('button',{name:'시험장 경로 비교하기'}))
  await user.click(await screen.findByRole('button',{name:'시험장 5곳 더 비교하기'}))
  const map = within(screen.getByLabelText('카카오 배경지도'))
  const tenth = await map.findByText('10')
  expect(sets.mock.calls.at(-1)?.[0]).toHaveLength(11)
  expect(tenth.style.color).toBeTruthy()
  const card = screen.getAllByRole('article')[9]
  expect(within(card).getByText('10').style.color).toBe(tenth.style.color)
  await user.click(tenth)
  expect(within(card).getByRole('region')).toBeVisible()
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it.each(['error','timeout'])('settles SDK failure on %s', async reason => {
  vi.resetModules()
  vi.useFakeTimers()
  const {loadMaps} = await import('./kakaoMaps')
  const result = expect(loadMaps('synthetic')).rejects.toThrow('지도 SDK')
  if (reason === 'error') {
    document.querySelector('script[src*="dapi.kakao.com"]')!.dispatchEvent(new Event('error'))
  } else {
    vi.advanceTimersByTime(8000)
  }
  await result
})
