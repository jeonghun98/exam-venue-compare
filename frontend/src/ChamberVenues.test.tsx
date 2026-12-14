import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App'
import { nearestWrittenVenues } from './ChamberVenues'
import { places } from './transit'

vi.mock('./chamberVenues.json', () => {
  const venue = {region:'특별광역시', address:'서울 시험로 1', written:[1], practical:[], lat:37.55, lng:126.97}
  return {default:[
    ...Array.from({length:6}, (_,n) => ({...venue,id:"chamber-"+n,name:'필기실 '+n,lat:37.55-n/100})),
    {...venue,id:'same',name:'같은 위치 별실'},
    {...venue,id:'same-origin',name:'출발 위치',lat:37.5559,lng:126.9723},
    {...venue,id:'unlocated',name:'위치 미확정',lng:undefined},
    {...venue,id:'practical',name:'실기 전용',written:[],practical:[1,2]},
    {...venue,id:'second',name:'2급 필기실',written:[2],lat:37.4979,lng:127.0276},
  ]}
})
afterEach(() => vi.unstubAllGlobals())

it('ranks only located written venues for this grade, excluding the origin and duplicate coordinates', () => {
  expect(nearestWrittenVenues(places[0],1).map(place => place.name)).toEqual(['필기실 0','필기실 1','필기실 2','필기실 3','필기실 4'])
  expect(nearestWrittenVenues(null,1)).toEqual([])
  expect(nearestWrittenVenues(places[0],2).map(place => place.name)).toEqual(['2급 필기실'])
})

it('browses all four official lists and posts only the selected grade’s written destinations', async () => {
  const user = userEvent.setup()
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({results:[]})))
  vi.stubGlobal('fetch',fetcher)
  render(<App/>)
  expect(screen.getByText('시험장까지')).toBeVisible()
  expect(screen.getByRole('heading',{name:'시험장 비교'})).toBeVisible()
  expect(screen.getByLabelText('시험 종류')).toHaveValue('chamber')
  expect(screen.getByLabelText('컴퓨터활용능력 급수')).toHaveValue('1')
  expect(screen.getByLabelText('출발지 검색어')).toHaveValue('')
  expect(screen.queryByLabelText('목적지 1 검색어')).toBeNull()
  await user.click(screen.getByRole('button',{name:'시험장 경로 비교하기'}))
  expect(screen.getByRole('alert')).toHaveTextContent('출발지를 선택해 주세요.')
  await user.selectOptions(screen.getByLabelText('출발지 목록에서 선택'),'seoul')
  expect(screen.getByRole('heading',{name:'가까운 필기 시험장 5곳'})).toBeVisible()
  expect(fetcher).not.toHaveBeenCalled()
  await user.click(screen.getByText('지역별 상시검정 시험장 목록'))
  const directory = within(screen.getByText('지역별 상시검정 시험장 목록').closest('details')!)
  expect(directory.getByText('같은 위치 별실')).toBeVisible()
  expect(directory.getByText('위치 미확정')).toBeVisible()
  const subject = directory.getByLabelText('목록 조회 종목')
  await user.selectOptions(subject,'practical')
  expect(directory.getByText('실기 전용')).toBeVisible()
  await user.click(screen.getByRole('button',{name:'시험장 경로 비교하기'}))
  const request = JSON.parse(fetcher.mock.calls[0][1].body)
  expect(request.origin.id).toBe('seoul')
  expect(request.destinations.map((p:{id:string}) => p.id)).toEqual(['chamber-0','chamber-1','chamber-2','chamber-3','chamber-4'])
  expect(request.destinations[0]).toEqual({id:'chamber-0',name:'필기실 0',lat:37.55,lng:126.97})
  await screen.findByRole('heading',{name:'컴퓨터활용능력 1급 필기 시험장 비교 결과'})
  expect(screen.getByText(/남은 시험장이 1곳/)).toBeVisible()
  expect(screen.queryByRole('button',{name:/더 비교하기/})).toBeNull()
  await user.selectOptions(screen.getByLabelText('컴퓨터활용능력 급수'),'2')
  expect(screen.queryByRole('region',{name:'비교 결과'})).toBeNull()
  expect(directory.getByText('실기 전용')).toBeVisible()
  await user.selectOptions(subject,'written')
  expect(directory.getByText('2급 필기실')).toBeVisible()
  await user.selectOptions(directory.getByLabelText('시험장 지역'),'제주도')
  expect(directory.getByText('해당 조건에 등록된 시험장이 없습니다.')).toBeVisible()
  await user.click(screen.getByRole('button',{name:'시험장 경로 비교하기'}))
  expect(screen.getByRole('alert')).toHaveTextContent('2곳 미만')
  await user.click(screen.getByRole('button',{name:'다른 목적지 비교'}))
  expect(screen.queryByRole('alert')).toBeNull()
  await user.click(screen.getByRole('button',{name:'시험장 비교'}))
  expect(screen.getByLabelText('컴퓨터활용능력 급수')).toHaveValue('2')
  await user.click(screen.getByText('지역별 상시검정 시험장 목록'))
  expect(screen.getByLabelText('시험장 지역')).toHaveValue('제주도')
  expect(fetcher).toHaveBeenCalledTimes(1)
})
it('preserves the catalog order for distance ties and ranks each requested prefix', async () => {
  const {writtenCandidates} = await import('./nearestPlaces')
  const origin = {id:'origin',name:'원점',lat:0,lng:0}
  const venue = (id:string,lng:number,written=[1]) => ({id,name:id,address:id,lat:0,lng,written})
  const venues = [venue('wrong-grade',0.25,[2]),venue('origin',0.5),venue('same-origin',0),
    venue('west',-1),venue('east',1),venue('same-building',-1),
    ...Array.from({length:21},(_,i)=>venue('other-'+i,2+i))]
  const all = writtenCandidates(origin,1,venues,Infinity)
  expect(all.map(row=>row.id)).toEqual(['west','east',...Array.from({length:21},(_,i)=>'other-'+i)])
  for (const limit of [5,10,15,20]) {
    expect(writtenCandidates(origin,1,venues,limit)).toEqual(all.slice(0,limit))
  }
  expect(writtenCandidates(origin,1,venues)).toEqual(all.slice(0,5))
  expect(writtenCandidates(origin,2,venues).map(row=>row.id)).toEqual(['wrong-grade'])
})
