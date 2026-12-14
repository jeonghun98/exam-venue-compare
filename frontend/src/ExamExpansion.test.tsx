import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App'
import type { Place, Result } from './transit'

vi.mock('./chamberVenues.json', () => {
  const sites = Array.from({length:12}, (_, i) => ({
    id:'venue-'+(i+1), name:'시험장 '+(i+1), region:'특별광역시', address:'시험로 '+(i+1),
    written:i < 8 ? [1,2] : [1], practical:[], lat:37.55-i*.01, lng:126.9723,
  }))
  return {default:[...sites, {...sites[4], id:'same-coordinates'}, {...sites[5], id:'no-location', lat:null}]}
})

afterEach(() => vi.unstubAllGlobals())
const button = (name:string) => screen.getByRole('button',{name})
const submit = () => button('시험장 경로 비교하기')
const more = () => button('시험장 5곳 더 비교하기')
const cards = () => screen.getAllByRole('article')
const reply = (results:Result[]) => new Response(JSON.stringify({results}))

function route({id}: Place, i:number): Result {
  const leg = {mode:'SUBWAY' as const, lineName:'일반선', from:'출발역', to:'도착역', durationSeconds:300}
  return {
    destinationId:id, status:'OK', provider:'MOCK', durationSeconds:id === 'venue-6' ? 300 : 900+i,
    transferCount:2, walkSeconds:id === 'venue-8' ? 0 : 60, legs:[leg],
    alternatives:[{durationSeconds:1500, transferCount:id === 'venue-9' ? 0 : 1, walkSeconds:90,
      legs:[{...leg, mode:'BUS', lineName:'대안 노선'}]}],
  }
}

async function start(exam='chamber', grade='1', first=(rows:Result[]) => rows) {
  const user = userEvent.setup()
  const batches:Place[][] = []
  let resolve!: (response:Response) => void
  const fetcher = vi.fn((_url, init) => {
    const {destinations} = JSON.parse(init.body)
    batches.push(destinations)
    if (batches.length === 2) return new Promise<Response>(done => {resolve = done})
    return Promise.resolve(reply(first(destinations.map(route))))
  })
  vi.stubGlobal('fetch',fetcher)
  render(<App/>)
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'seoul')
  await user.selectOptions(screen.getByLabelText('시험 종류'),exam)
  if (exam === 'chamber') await user.selectOptions(screen.getByLabelText('컴퓨터활용능력 급수'),grade)
  expect(fetcher).not.toHaveBeenCalled()
  await user.click(submit())
  await screen.findByRole('region',{name:'비교 결과'})
  const finish = (response=reply(batches[1].map(route).reverse())) => act(async () => resolve(response))
  return {user, batches, finish}
}

it('fetches positions 6–10 once, preserves the selected alternative and reranks the entire result', async () => {
  const {user,batches,finish} = await start()
  expect(batches[0].map(v=>v.name)).toEqual(['시험장 1','시험장 2','시험장 3','시험장 4','시험장 5'])
  await user.click(button('시험장 1 위치'))
  await user.click(within(screen.getByRole('group',{name:'경로 선택'})).getByRole('button',{name:/대안 노선/}))
  const details = screen.getByRole('region',{name:'시험장 1 상세 경로'})
  await user.dblClick(more())
  expect(batches[1].map(v=>v.name)).toEqual(['시험장 6','시험장 7','시험장 8','시험장 9','시험장 10'])
  expect(button('시험장 추가 조회 중…')).toBeDisabled()
  expect(details).toHaveTextContent('대안 노선')
  expect(cards()).toHaveLength(5)
  await finish()
  expect(cards()).toHaveLength(10)
  expect(cards()[0]).toHaveTextContent('시험장 6')
  expect(details).toHaveTextContent('대안 노선')
  expect(button('시험장 1 위치')).toHaveAttribute('aria-pressed','true')
  expect(screen.getByText(/경로 조회 시각이 다릅니다/)).toBeVisible()
  expect(screen.queryByRole('button',{name:/더 비교하기/})).toBeNull()
  const colors = new Set()
  for (const [i, card] of cards().entries()) {
    const marker = button(card.querySelector('strong')!.textContent+' 위치').querySelector('text')!
    const label = String(i+1)
    expect(marker.textContent).toBe(label)
    const color = marker.getAttribute('fill')
    expect(color).toBeTruthy()
    expect(within(card).getByText(label)).toHaveStyle({color})
    colors.add(color)
  }
  expect(colors.size).toBe(10)
  await user.click(button('최소 환승'))
  expect(cards()[0]).toHaveTextContent('시험장 9')
  await user.click(button('최소 도보'))
  expect(cards()[0]).toHaveTextContent('시험장 8')
  await user.click(button('버스'))
  expect(cards()[0]).toHaveTextContent('대안 노선')
  expect(batches).toHaveLength(2)
  await user.click(submit())
  expect(batches[2]).toEqual(batches[0])
  expect(cards()).toHaveLength(5)
  expect(more()).toBeEnabled()
})

it.each(['history','engineer'])('expands national %s results even when every initial route failed', async exam => {
  const {user,batches,finish} = await start(exam,'1',rows=>rows.map(r=>({...r,status:'NO_ROUTE'})))
  await user.click(more())
  await finish()
  expect(batches.map(batch=>batch.length)).toEqual([5,5])
  expect(new Set(batches.flat().map(p=>p.id)).size).toBe(10)
  expect(screen.getAllByText('경로 없음')).toHaveLength(5)
  expect(screen.getByText('5 / 10곳 비교 가능')).toBeVisible()
})

it('uses the remaining eligible sites only, retaining errors and controls changed during expansion', async () => {
  const {user,batches,finish} = await start('chamber','2')
  await user.click(button('시험장 3곳 더 비교하기'))
  expect(batches[1]).toHaveLength(3)
  await user.click(button('지하철'))
  await user.click(button('최소 도보'))
  const rows = batches[1].map(route)
  await finish(reply([{...rows[0],status:'UPSTREAM_TIMEOUT'}, {...rows[1],status:'RATE_LIMITED'}, rows[2]]))
  expect(button('최소 도보')).toHaveFocus()
  expect(button('지하철')).toHaveAttribute('aria-pressed','true')
  expect(cards()[0]).toHaveTextContent('시험장 8')
  expect(screen.getByText('응답 시간 초과')).toBeVisible()
  expect(screen.getByText('조회 한도 초과')).toBeVisible()
  expect(button('시험장 6 위치').querySelector('text')).toHaveTextContent('–')
  expect(screen.getByText('6 / 8곳 비교 가능')).toBeVisible()
})

it.each(['network','missing','duplicate','out-of-range'])('keeps the original cards on %s failure', async issue => {
  const {user,batches,finish} = await start()
  await user.click(more())
  const rows = batches[1].map(route)
  if (issue === 'missing') rows.pop()
  if (issue === 'duplicate') rows[0] = rows[1]
  if (issue === 'out-of-range') rows[0] = route(batches[0][0],0)
  await finish(issue === 'network' ? new Response(null,{status:503}) : reply(rows))
  expect(screen.getByRole('alert')).toHaveTextContent('기존 결과')
  expect(cards()).toHaveLength(5)
  expect(screen.queryByRole('button',{name:/더 비교하기/})).toBeNull()
  expect(batches).toHaveLength(2)
})

it.each(['menu','origin','grade','exam','refresh'])('ignores late expansion after changing %s', async change => {
  const {user,batches,finish} = await start()
  await user.click(more())
  if (change === 'menu') await user.click(button('다른 목적지 비교'))
  if (change === 'origin') await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'gangnam')
  if (change === 'grade') await user.selectOptions(screen.getByLabelText('컴퓨터활용능력 급수'),'2')
  if (change === 'exam') await user.selectOptions(screen.getByLabelText('시험 종류'),'history')
  await user.click(change === 'menu' ? button('경로 비교하기') : submit())
  await finish(change === 'origin' || change === 'grade' ? new Response(null,{status:502}) : undefined)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(cards()).toHaveLength(change === 'menu' ? 3 : 5)
  expect(batches).toHaveLength(3)
  expect(screen.queryByText(/경로 조회 시각이 다릅니다/)).toBeNull()
})
