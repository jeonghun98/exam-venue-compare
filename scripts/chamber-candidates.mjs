import {readFile} from 'node:fs/promises'
import {nearestPlaces, validCoordinates, writtenPlaces} from '../frontend/src/nearestPlaces.ts'

const files = {
  chamber: 'chamberVenues.json',
  history: 'historyVenues2026.json',
  engineer: 'engineerVenues.json',
}

export async function loadCatalog(exam, grade) {
  if (!Object.hasOwn(files, exam)) throw Error('Unknown exam.')
  const url = new URL('../frontend/src/' + files[exam], import.meta.url)
  const venues = JSON.parse(await readFile(url, 'utf8'))
  if (exam === 'chamber') return writtenPlaces(grade, venues)
  return venues.map(venue => ({...venue, id:venue.id ?? 'exam-' + venue.region + '-' + venue.name}))
}

// Keep all rooms locally, but submit only the first catalog location per building.
// An address match can also connect two otherwise separate coordinate groups.
export function buildings(venues) {
  const valid = venues.filter(validCoordinates)
  const point = room => 'point:' + room.lat + ',' + room.lng
  const byIdentity = new Map()
  for (const room of valid) {
    const address = room.address?.replace(/\s+/g, '')
    const keys = [point(room)]
    if (address) keys.push('address:' + address)
    const identities = new Set(keys.flatMap(key => [...(byIdentity.get(key) ?? [key])]))
    for (const key of identities) byIdentity.set(key, identities)
  }
  // Group in a second pass so even transitive matches retain catalog order.
  const groups = new Map()
  for (const room of valid) {
    const identity = byIdentity.get(point(room))
    if (!groups.has(identity)) groups.set(identity, [])
    groups.get(identity).push(room)
  }
  return Array.from(groups.values(), rooms => ({...rooms[0], rooms}))
}

export function candidatesFor(origin, catalog, limit) {
  const available = catalog.filter(({rooms}) => !rooms.some(room => room.id === origin.id ||
    (room.lat === origin.lat && room.lng === origin.lng)))
  return nearestPlaces(origin, available, limit)
}
