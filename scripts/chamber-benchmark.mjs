import {setTimeout as delay} from 'node:timers/promises'
import {measure} from './chamber-metrics.mjs'

const samples = [[], []]
const repetitions = 30
for (let i = 0; i < repetitions; i++) {
  const run = await measure(Array.from({length:10}, (_, n) => n), async group => {
    await delay(5 + (i % 5) * 2)
    return {results: group.map(() => ({status:'OK', durationSeconds:60}))}
  })
  for (const [n, point] of run.milestones.entries()) samples[n].push(point.elapsedMs)
}
function percentiles(values) {
  values.sort((a,b) => a-b)
  const at = p => Number(values[Math.ceil(p * values.length)-1].toFixed(2))
  return {p50:at(0.5), p95:at(0.95)}
}
console.log(JSON.stringify({source:'synthetic-delay', unit:'ms', repetitions,
  first5:percentiles(samples[0]), expanded10:percentiles(samples[1])}))
