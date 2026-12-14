import test from 'node:test'
import assert from 'node:assert/strict'
import {buildings, candidatesFor, loadCatalog} from './chamber-candidates.mjs'
import {origins, presets} from './chamber-origins.mjs'

test('linked addresses and coordinates preserve every room in catalog order', () => {
  const venues = [[0,'가'],[1,'나'],[2,'다'],[0,' 나 '],[3,'라'],[3,'다']]
    .map(([lng,address],i) => ({lat:37,lng:127+lng,address,id:String(i)}))
  const groups = buildings(venues)
  assert.deepEqual(groups.map(v => v.id), ['0','2'])
  assert.deepEqual(groups.map(v => v.rooms.map(r => r.id)), [['0','1','3'],['2','4','5']])
  assert.deepEqual(candidatesFor({id:'origin',lat:37,lng:128},groups,5).map(v => v.id), ['2'])
})

test('invalid coordinates and origin omitted, short catalog and stable ties supported', () => {
  const origin = {id:'origin',lat:0,lng:0}
  const venues = [[0,0],[0,1],[0,-1],[91,0],[0,181],[0,NaN],[null,3],[Infinity,-5]]
    .map(([lat,lng],i) => ({id:String(i), lat,lng}))
  assert.deepEqual(candidatesFor(origin,buildings(venues),5).map(v => v.id), ['1','2'])
})

test('providers retain exam-specific rows but count each eligible site once', async () => {
  for (const [exam, grade, size] of [['chamber',1,61],['chamber',2,61],['history',null,236],['engineer',null,235]]) {
    const raw = await loadCatalog(exam, grade)
    if (exam === 'chamber') assert.ok(raw.every(v => v.written.includes(grade)))
    const catalog = buildings(raw)
    assert.equal(catalog.length,size)
    assert.equal(new Set(catalog.map(v => v.id)).size, size)
    assert.equal(new Set(catalog.map(v => [v.lat,v.lng].join())).size, size)
  }
  assert.equal(new Set(origins.map(v => v.id)).size,origins.length)
  assert.deepEqual(presets.expanded, origins.map(v => v.id))
  assert.ok(presets.basic.every(id => presets.expanded.includes(id)))
})
