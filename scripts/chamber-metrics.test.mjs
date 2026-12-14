import test from 'node:test'
import assert from 'node:assert/strict'
import {evaluate,batches,measure,measurements,summarize} from './chamber-metrics.mjs'

const ok = durationSeconds => ({status:'OK', durationSeconds})
for (const rank of [1,6,11,16]) {
  test('distance rank '+rank+' is fastest', () => {
    const rows = Array.from({length:20},(_,i) => ok(i === rank-1 ? 300 : 600+i))
    const {policies,partial} = evaluate(rows)
    assert.equal(partial,false)
    for (const policy of policies) {
      assert.equal(policy.fastestIncluded, policy.limit >= rank)
      assert.equal(policy.missedSeconds, policy.limit >= rank ? 0 : 300)
      assert.equal(policy.topThreeIncluded, policy.limit >= rank ? 3 : 2)
    }
  })
}
test('tied fastest and top-three boundary follow distance order', () => {
  const rows = Array.from({length:8},(_,i) => ok([300,301,301,305,304,300,301,305][i]))
  assert.deepEqual(evaluate(rows).policies.map(p => [p.fastestIncluded,p.topThreeIncluded,p.missedSeconds]),
    [[true,2,0],[true,3,0],[true,3,0],[true,3,0]])
})
test('no route, unknown, and a later success', () => {
  const rows = Array(6).fill({status:'NO_ROUTE'})
  const none = evaluate(rows)
  assert.equal(none.partial,false)
  assert.equal(none.zeroSuccess,true)
  assert.equal(none.policies[0].fastestIncluded,null)
  assert.equal(none.policies[0].missedSeconds,null)
  rows[5]=ok(99)
  let first = evaluate(rows).policies[0]
  assert.equal(first.zeroSuccess,true)
  assert.equal(first.fastestIncluded,false)
  assert.equal(first.missedSeconds,null)
  for (const status of ['UPSTREAM_TIMEOUT','UPSTREAM_ERROR','RATE_LIMITED']) {
    rows[0]={status}
    const mixed = evaluate(rows)
    assert.equal(mixed.partial,true)
    assert.equal(mixed.counts[status],1)
  }
})
test('batch sizes and id uniqueness including tails', () => {
  for (let n=0;n<=62;n++) {
    const rows = Array.from({length:n},(_,i)=>i)
    const groups = batches(rows)
    assert.deepEqual(groups.flat(), n<2 ? [] : rows)
    assert.ok(groups.every(group=>group.length>=2 && group.length<=5))
  }
})
test('stopping within a batch keeps a measured prefix and does not retry', async () => {
  const candidates = Array.from({length:20},(_,i)=>i)
  const seen = []
  const summary = await measure(candidates,async group=>{
    seen.push(group)
    return group[0] === 0 ? {results:group.map(()=>ok(90))} :
      {results:[{status:'RATE_LIMITED'}],stop:'LOCAL_LIMIT'}
  })
  assert.deepEqual(seen.map(x=>x.length),[5,5])
  assert.equal(summary.posts,2)
  assert.equal(summary.counts.UNMEASURED,14)
  assert.equal(summary.counts.RATE_LIMITED,1)
  assert.equal(summary.partial,true)
})
test('malformed, duplicate and provider-mismatched rows cannot silently affect ranking', () => {
  const group = [{id:'a'},{id:'b'}]
  const row = {destinationId:'a',provider:'MOCK',...ok(30)}
  assert.throws(()=>measurements(group,'MOCK',[row,row]))
  assert.throws(()=>measurements(group,'MOCK',[row,{...row,destinationId:'b',provider:'KAKAO'}]))
  assert.throws(()=>measurements(group,'MOCK',[row,{...row,destinationId:'b',durationSeconds:null}]))
  assert.deepEqual(measurements(group,'MOCK',[{...row,destinationId:'b',durationSeconds:40},row]),[ok(30),ok(40)])
})

test('only a full survey sees a fastest venue after rank 20', () => {
  const rows = [...Array(20).fill(ok(600)),ok(30)]
  const {policies} = evaluate(rows,Infinity)
  assert.deepEqual(policies.map(p => p.policy),['TOP_5','TOP_10','TOP_15','TOP_20','ALL'])
  assert.deepEqual(policies.map(p => p.fastestIncluded),[false,false,false,false,true])
  assert.equal(policies[3].missedMinutes,9.5)
  assert.deepEqual(evaluate(rows.slice(0,5),5).policies.map(p=>p.policy),['TOP_5'])
})

test('M3-1 alternative minima, complete ties, null and zero attributes', () => {
  const row = (i,transferCount,walkSeconds,alternatives=[]) => ({
    destinationId:String(i),provider:'MOCK',...ok(60),transferCount,walkSeconds,alternatives,
  })
  const inputs = [row(0,2,20,[{durationSeconds:70,transferCount:0,walkSeconds:30}]),
    row(1,1,1),row(2,null,null),row(3,null,null),row(4,null,null),
    row(5,1,2,[{durationSeconds:80,transferCount:0,walkSeconds:0}])]
  const projected = measurements(inputs.map(r=>({id:r.destinationId})), 'MOCK', inputs)
  const first = evaluate(projected).policies[0]
  assert.equal(first.minTransfersIncluded,true)
  assert.equal(first.minWalkingIncluded,false)
  assert.equal(first.topThreeIncluded,2)
  assert.equal(first.fastestIncluded,true)
  assert.equal(evaluate([ok(90)]).policies[0].minWalkingIncluded,null)
  assert.equal(evaluate([ok(90)]).policies[0].minTransfersIncluded,null)
})

test('sample-specific denominators, loss distribution, >=5 and >=10 minute boundaries', () => {
  const no = {status:'NO_ROUTE'}
  const sample = loss => evaluate([ok(60+loss),no,no,no,no,ok(60)])
  const none = evaluate(Array(6).fill(no))
  const partial = evaluate([{status:'UPSTREAM_TIMEOUT'},ok(5000),no,no,no,ok(60)])
  const {complete,partial:incomplete} = summarize([sample(0),sample(300),sample(600),none,partial])
  const stats = complete.policies[0]
  assert.equal(complete.samples,4)
  assert.equal(stats.fastestSamples,3)
  assert.equal(stats.fastestRate,1/3)
  assert.equal(stats.topThreeRate,0.5)
  assert.equal(stats.topThreeSamples,6)
  assert.deepEqual(stats.missedSeconds,{mean:300,max:600,p50:300,p95:600})
  assert.deepEqual(stats.missedMinutes,{mean:5,max:10,p50:5,p95:10})
  assert.equal(stats.missed5mRate,2/3)
  assert.equal(stats.missed10mRate,1/3)
  assert.equal(stats.minWalkingRate,null)
  assert.equal(incomplete.samples,1)
  assert.equal(incomplete.policies[0].missedSeconds.max,4940)
})
