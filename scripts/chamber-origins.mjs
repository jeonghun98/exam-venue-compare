import {places} from '../frontend/src/transit.ts'
import history from '../frontend/src/historyVenues2026.json' with {type:'json'}

// Use the actual catalog location, not an assumed nearby station or entrance.
function catalogOrigin(id, venueId, category) {
  const venue = history.find(v => v.id === venueId)
  if (!Number.isFinite(venue?.lat) || !Number.isFinite(venue?.lng)) {
    throw Error('Missing fixed experiment origin: ' + id)
  }
  const {name, lat, lng} = venue
  return {id, name, lat, lng, category}
}

export const origins = [
  ...places.map(place => ({...place, category:'대형 환승역'})),
  // https://en.wikipedia.org/wiki/Gwanggyo_Jungang_station
  {id:'gwanggyo', name:'광교중앙역', lat:37.2885, lng:127.0516, category:'일반 지하철역'},
  catalogOrigin('dongtan', 'history-0ca64b0c4096', '주거지역'),
  catalogOrigin('ilsan', 'history-042bc72024eb', '주거지역'),
  catalogOrigin('bucheon', 'history-f1eb2c5beb0b', '주거지역'),
  catalogOrigin('anyang', 'history-735430a37bf5', '주거지역'),
  catalogOrigin('suwon', 'history-ebc126b25f9c', '버스 중심 지역'),
  catalogOrigin('jeju', 'history-fd8df252487f', '버스 중심 지역'),
  catalogOrigin('dangjin', 'history-810dcf13ab49', '지하철 접근성이 낮은 지역'),
  catalogOrigin('pyeongtaek', 'history-478f3605db64', '수도권 외곽 지역'),
  catalogOrigin('incheon', 'history-d121c18438cf', '지방 광역시'),
  catalogOrigin('daejeon', 'history-0d7609985ba4', '지방 광역시'),
  catalogOrigin('busan', 'history-e7e7f10ce977', '지방 광역시'),
  catalogOrigin('daegu', 'history-3bc97360ee12', '지방 광역시'),
]

export const presets = {
  basic:['seoul', 'dongtan', 'busan'],
  expanded:origins.map(origin => origin.id),
}
