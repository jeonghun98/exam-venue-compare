import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'

const execute = promisify(execFile)
const cli = fileURLToPath(new URL('./chamber-experiment.mjs',import.meta.url))
async function run(t, scenario, args = []) {
  const live = scenario === 'budget'
  const groups = []
  let child
  let preflights = 0
  const server = createServer(async (request,response) => {
    response.setHeader('Content-Type','application/json')
    if (request.url === '/api/chamber-experiment') {
      preflights++
      response.end(JSON.stringify({provider:scenario === 'mismatch' || live ? 'KAKAO' : 'MOCK',
        budget:live ? 5 : 20, perMinute:60, externalStarts:0, stopped:null}))
      return
    }
    assert.equal(request.method,'POST')
    assert.equal(request.url,'/api/route-comparisons')
    assert.equal(request.headers['x-onesearch-experiment'],'1')
    let text = ''
    for await (const part of request) text += part
    const {destinations} = JSON.parse(text)
    groups.push(destinations.map(row=>row.id))
    if (scenario === 'interrupt') {
      child.kill('SIGINT')
      return
    }
    if (scenario === 'disconnect') {
      response.destroy()
      return
    }
    const stopping = ['LOCAL_LIMIT','UPSTREAM_LIMIT','AUTH_FAILURE'].includes(scenario)
    const rows = stopping ? destinations.slice(0,2) : destinations
    const counts = {'External-Starts':live ? rows.length : 0,'Skipped':destinations.length-rows.length,'Local-Rejections':0,
      'Upstream-Limits':0,'Auth-Failures':0}
    if (stopping) {
      counts[{'LOCAL_LIMIT':'Local-Rejections','UPSTREAM_LIMIT':'Upstream-Limits','AUTH_FAILURE':'Auth-Failures'}[scenario]]++
    }
    for (const [key,value] of Object.entries(counts)) response.setHeader('X-Experiment-'+key,String(value))
    response.end(JSON.stringify({results:rows.map((p,i)=>({destinationId:p.id,provider:live ? 'KAKAO' : 'MOCK',
      status:stopping && i === 1 ? scenario === 'AUTH_FAILURE' ? 'UPSTREAM_ERROR' : 'RATE_LIMITED' : 'OK',
      durationSeconds:75, legs:['PRIVATE_SYNTHETIC_MARKER']}))}))
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const command = ['--experimental-strip-types',cli,'--port',String(server.address().port),...args]
  const execution = execute(process.execPath,command,{env:{CI:live ? '' : 'true'},timeout:10000})
  child = execution.child
  const output = await execution.catch(e=>e)
  assert.doesNotMatch(output.stdout+output.stderr,/PRIVATE_SYNTHETIC_MARKER|chamber-\d+/)
  return {groups,preflights, summary: output.stdout.trim() ? JSON.parse(output.stdout) : null, exit:output.code ?? 0}
}
test('all 61 coordinates via the actual CLI, including a rebalanced tail', async t => {
  const {groups,summary,exit} = await run(t,'OK',['--all','--grade','2','--origin','gangnam'])
  assert.equal(exit,0)
  assert.equal(summary.scope,'all')
  assert.equal(summary.posts,13)
  assert.equal(summary.externalStarts,0)
  assert.equal(summary.referenceSize,61)
  assert.deepEqual(groups.slice(-2).map(g=>g.length),[4,2])
  assert.equal(new Set(groups.flat()).size,61)
})
for (const stop of ['LOCAL_LIMIT','UPSTREAM_LIMIT','AUTH_FAILURE']) {
  test('partial HTTP response retains the measured prefix after '+stop, async t => {
    const {groups,summary,exit} = await run(t,stop)
    assert.equal(exit,1)
    assert.equal(groups.length,1)
    assert.equal(summary.partial,true)
    assert.equal(summary.stopped,stop)
    assert.equal(summary.counts.OK,1)
    assert.equal(summary.counts.UNMEASURED,18)
    assert.equal(summary.externalCountComplete,true)
    assert.equal(summary.localRejections,Number(stop === 'LOCAL_LIMIT'))
    assert.equal(summary.upstreamLimits,Number(stop === 'UPSTREAM_LIMIT'))
    assert.equal(summary.authFailures,Number(stop === 'AUTH_FAILURE'))
  })
}
test('preflight fails closed on provider mismatch and CI live option', async t => {
  const mismatch = await run(t,'mismatch')
  assert.equal(mismatch.exit,1)
  assert.deepEqual(mismatch.groups,[])
  assert.equal(mismatch.preflights,1)
  const denied = await run(t,'mismatch',['--live','--budget','20','--per-minute','60'])
  assert.equal(denied.exit,1)
  assert.equal(denied.preflights,0)
})

test('dry-run plans expanded costs without even a preflight', async t => {
  const {groups,summary,preflights,exit} = await run(t,'OK',['--dry-run','--live','--preset','expanded','--limit','10'])
  assert.equal(exit,0)
  assert.equal(preflights,0)
  assert.deepEqual(groups,[])
  assert.equal(summary.expectedPosts,summary.origins.length*2)
  assert.equal(summary.expectedExternalStarts,summary.origins.length*10)
})

test('one lookup per candidate, not one POST series per policy', async t => {
  const {groups,summary,exit} = await run(t,'OK',['--exam','history','--preset','basic','--limit','10'])
  assert.equal(exit,0)
  assert.equal(groups.length,summary.runs.length*2)
  assert.equal(summary.externalStarts,0)
  assert.equal(summary.summary.complete.samples,summary.runs.length)
  for (const [i,run] of summary.runs.entries()) {
    assert.equal(new Set(groups.slice(2*i,2*i+2).flat()).size,10)
    assert.deepEqual(run.policies.map(p=>p.policy),['TOP_5','TOP_10'])
    assert.equal(run.grade,null)
    assert.match(run.timeSlot,/KST$/)
  }
})

test('global budget across origins prevents sending a second batch', async t => {
  // Only a loopback fixture identifies as KAKAO. No credentials or external provider.
  const {groups,summary,exit} = await run(t,'budget',['--live','--budget','5','--per-minute','60','--preset','basic'])
  assert.equal(exit,1)
  assert.equal(groups.length,1)
  assert.equal(summary.stopped,'BUDGET_EXHAUSTED')
  assert.equal(summary.externalStarts,5)
  assert.equal(summary.runs[0].counts.UNMEASURED,15)
  assert.equal(summary.runs[1].counts.UNMEASURED,20)
  assert.equal(summary.runs[1].posts,0)
  assert.equal(summary.summary.complete.samples,0)
})
for (const scenario of ['interrupt','disconnect']) {
  test(scenario + ' marks external count unknown and does not retry', async t => {
    const {groups,summary,exit} = await run(t,scenario)
    assert.equal(exit,1)
    assert.equal(groups.length,1)
    assert.equal(summary.stopped,scenario === 'interrupt' ? 'INTERRUPTED' : 'POST_FAILED')
    assert.equal(summary.externalCountComplete,false)
    assert.equal(summary.counts.UNMEASURED,20)
    assert.equal(summary.partial,true)
  })
}
