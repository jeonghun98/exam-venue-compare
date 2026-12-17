import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App'
import type { Place } from './transit'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const button = (name:string) => screen.getByRole('button',{name})
const submit = () => button('시험장 경로 비교하기')
const setField = (label:string, value:string) => fireEvent.change(screen.getByLabelText(label),{target:{value}})
const date = '2099-12-31'

async function setup() {
  const user = userEvent.setup()
  render(<App/>)
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'seoul')
  return user
}

function reply(body:string) {
  const {destinations,departureAt} = JSON.parse(body)
  const results = destinations.map(({id}:Place,i:number) => ({
    destinationId:id, provider:'MOCK', requestedDepartureAt:departureAt, timeBasis:'SERVICE_CHECKED',
    status:['NOT_OPERATING','SERVICE_UNKNOWN','UPSTREAM_TIMEOUT'][i] ?? 'OK',
    serviceStatus:i < 3 ? 'UNKNOWN' : 'OPERATING',
    durationSeconds: i === 3 ? 600 : 1200, transferCount:i === 3 ? 1 : 0, walkSeconds:60, legs:[],
    alternatives:[{durationSeconds:1800, transferCount:1, walkSeconds:30, legs:[]}],
  }))
  return new Response(JSON.stringify({results}))
}

it('keeps the default body, validates native inputs and scopes time to exams', async () => {
  const fetcher = vi.fn((_url,init) => Promise.resolve(reply(init.body)))
  vi.stubGlobal('fetch',fetcher)
  const user = await setup()
  expect(screen.queryByLabelText('시험일')).toBeNull()
  await user.click(submit())
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).not.toHaveProperty('departureAt')
  await user.click(button('출발시간 지정'))
  expect(screen.getByLabelText('시험일')).toHaveAttribute('type','date')
  expect(screen.getByLabelText('출발시간')).toHaveAttribute('type','time')
  setField('시험일',date)
  await user.click(submit())
  expect(screen.getByRole('alert')).toHaveTextContent('정확히 입력')
  setField('시험일','2000-01-01')
  setField('출발시간','07:30')
  await user.click(submit())
  expect(screen.getByRole('alert')).toHaveTextContent('현재보다 늦은')
  expect(fetcher).toHaveBeenCalledTimes(1)
  await user.click(button('다른 목적지 비교'))
  expect(screen.queryByLabelText('시험일')).toBeNull()
  await user.click(button('경로 비교하기'))
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).not.toHaveProperty('departureAt')
})

it('compares the same KST minute across both batches, alternative routes, sorting and markers', async () => {
  const fetcher = vi.fn((_url,init) => Promise.resolve(reply(init.body)))
  vi.stubGlobal('fetch',fetcher)
  const user = await setup()
  await user.click(button('출발시간 지정'))
  setField('시험일',date)
  setField('출발시간','23:45')
  await user.click(submit())
  expect(screen.getByText(/2099-12-31 23:45 출발/)).toBeVisible()
  expect(screen.getByText(/배차 대기시간/)).toHaveTextContent('실시간 정보가 아닙니다')
  expect(screen.getByText('지정 시각 운행 안 함')).toBeVisible()
  expect(screen.getByText('지정 시각 운행 여부 미확인')).toBeVisible()
  const first = screen.getAllByRole('article')[0]
  expect(first).toHaveTextContent('계산상 도착 23:55')
  await user.click(within(first).getByRole('button'))
  await user.click(within(screen.getByRole('group',{name:'경로 선택'})).getByRole('button',{name:/30분/}))
  expect(first).toHaveTextContent('선택 경로 · 30분 · 계산상 도착 다음 날 00:15')
  await user.click(button('최소 환승'))
  const name = first.querySelector('strong')!.textContent
  expect(button(name+' 위치').querySelector('text')).toHaveTextContent('2')
  await user.click(button('시험장 5곳 더 비교하기'))
  expect(fetcher).toHaveBeenCalledTimes(2)
  for (const [,init] of fetcher.mock.calls) expect(JSON.parse(init.body).departureAt).toBe(date+'T23:45:00+09:00')
  expect(screen.getAllByRole('article')).toHaveLength(4)
  setField('시험일','2099-12-30')
  expect(screen.queryByRole('article')).toBeNull()
})

it('ignores a late timed response and rejects silent fallback or an unsupported provider', async () => {
  let finish!: () => void
  const fetcher = vi.fn((_url,init) => Promise.resolve(reply(init.body)))
    .mockImplementationOnce((_url,init) => new Promise<Response>(resolve => {finish = () => resolve(reply(init.body))}))
    .mockResolvedValueOnce(new Response(JSON.stringify({message:'시간 지정 미지원'}),{status:400}))
    .mockResolvedValueOnce(new Response(JSON.stringify({results:[{provider:'KAKAO',status:'OK'}]})))
  vi.stubGlobal('fetch',fetcher)
  const user = await setup()
  await user.click(button('출발시간 지정'))
  setField('시험일',date)
  setField('출발시간','07:30')
  await user.click(submit())
  expect(screen.getByLabelText('출발시간')).toBeEnabled()
  setField('출발시간','07:31')
  await user.click(submit())
  await act(async () => finish())
  expect(screen.getByRole('alert')).toHaveTextContent('시간 지정 미지원')
  await user.click(submit())
  expect(screen.getByRole('alert')).toHaveTextContent('지정 시각 기준의 경로인지 확인할 수 없습니다')
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('hides time controls when disabled', () => {
  vi.stubEnv('VITE_DEPARTURE_ENABLED','false')
  render(<App/>)
  expect(screen.queryByText('출발시간 지정')).toBeNull()
})
