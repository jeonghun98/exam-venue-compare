import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App'

vi.mock('./engineerVenues.json', () => ({default: [
  {region:'서울', name:'시범학교', address:'서울 강남구 합성로 1', lat:37.51, lng:127.02},
  {region:'서울', name:'시범대학', address:'서울 종로구 합성로 2'},
  ...[1,2,3,4].map(n => ({region:'서울',name:'시험센터 '+n,lat:37.5+n*.01,lng:127.1})),
  {region:'부산', name:'부산 시험장'},
  {region:'서울서부',name:'홍대 시험장',lat:37.5572,lng:126.9237},
]}))
afterEach(() => vi.unstubAllGlobals())

it('compares only confirmed locations using the exam venue labels, and clears them on changing office', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({places:[
    {id:'place-42',name:'검색 주소',address:'서울 종로구 합성로 2',lng:126.98,lat:37.57},
  ]}))).mockResolvedValueOnce(new Response(JSON.stringify({results:[]})))
  vi.stubGlobal('fetch',fetcher)
  render(<App/>)
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'), 'yongsan')
  await user.selectOptions(screen.getByLabelText('시험 종류'), 'engineer')
  await user.selectOptions(screen.getByLabelText('관할기관'),'서울')
  await user.click(screen.getByLabelText(/시범학교/))
  await user.click(screen.getByLabelText(/시범대학/))
  await user.click(screen.getByRole('button',{name:'시험장 경로 비교하기'}))
  expect(screen.getByRole('alert')).toHaveTextContent('위치를 확인')
  expect(fetcher).not.toHaveBeenCalled()
  expect(screen.queryByLabelText('시범대학 목록에서 선택')).toBeNull()
  const addressInput = screen.getByLabelText('시범대학 검색어')
  expect(addressInput).toHaveAttribute('readonly')
  await user.type(addressInput, '서울역')
  expect(addressInput).toHaveValue('서울 종로구 합성로 2')
  expect(screen.getByLabelText('시범대학 검색 유형')).toBeDisabled()
  await user.click(screen.getByRole('button',{name:'조회'}))
  const query = new URL(fetcher.mock.calls[0][0], 'http://localhost').searchParams
  expect(query.get('type')).toBe('address')
  expect(query.get('query')).toBe('서울 종로구 합성로 2')
  await user.click(await screen.findByRole('button',{name:/검색 주소/}))
  await user.click(screen.getByRole('button',{name:'시험장 경로 비교하기'}))
  const request = JSON.parse(fetcher.mock.calls[1][1].body)
  expect(request.origin.id).toBe('yongsan')
  expect(request.destinations).toEqual([
    expect.objectContaining({name:'시범학교',lat:37.51,lng:127.02}),
    {id:'place-42',name:'시범대학',lat:37.57,lng:126.98},
  ])
  expect(screen.queryByRole('button',{name:/더 비교하기/})).toBeNull()
  await user.selectOptions(screen.getByLabelText('관할기관'),'부산')
  expect(screen.queryByLabelText(/시범학교/)).toBeNull()
  expect(screen.getByLabelText('부산 시험장')).not.toBeChecked()
  expect(screen.queryByRole('region',{name:'비교 결과'})).toBeNull()
  await user.click(screen.getByRole('button',{name:'다른 목적지 비교'}))
  expect(screen.getByLabelText('목적지 1 검색어')).toHaveValue('홍대입구역')
})

it('allows at most five venues and clears selection on a new exam', async () => {
  const user = userEvent.setup()
  render(<App/>)
  const mode = screen.getByLabelText('시험 종류')
  expect(within(mode).getAllByRole('option').map(option => option.textContent)).toEqual(['컴퓨터활용능력 필기','한국사능력검정시험','기사시험필기'])
  await user.selectOptions(mode,'engineer')
  await user.selectOptions(screen.getByLabelText('관할기관'),'서울')
  const choices = screen.getAllByRole('checkbox')
  for (const choice of choices.slice(0,5)) await user.click(choice)
  expect(choices[5]).toBeDisabled()
  await user.click(choices[0])
  expect(choices[5]).toBeEnabled()
  await user.selectOptions(mode,'history')
  await user.selectOptions(mode,'engineer')
  await user.selectOptions(screen.getByLabelText('관할기관'),'서울')
  expect(screen.getAllByRole('checkbox').every(box => !(box as HTMLInputElement).checked)).toBe(true)
})

it('updates the five nearest geocoded venues when the origin changes and compares those locations', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({results:[]})))
  vi.stubGlobal('fetch',fetcher)
  render(<App/>)
  await user.selectOptions(screen.getByLabelText('시험 종류'),'engineer')
  expect(screen.getByLabelText('관할기관')).toHaveValue('')
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'seoul')
  expect(screen.getByText('홍대 시험장',{selector:'strong'})).toBeVisible()
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'gangnam')
  expect(screen.queryByText('홍대 시험장',{selector:'strong'})).toBeNull()
  await user.click(screen.getByRole('button',{name:'시험장 경로 비교하기'}))
  const request = JSON.parse(fetcher.mock.calls[0][1].body)
  expect(request.origin.id).toBe('gangnam')
  expect(request.destinations).toHaveLength(5)
  expect(request.destinations[0].name).toBe('시범학교')
  expect(request.destinations.map((p: {name: string}) => p.name)).not.toContain('시범대학')
})
