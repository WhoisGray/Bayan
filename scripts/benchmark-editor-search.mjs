// Synthetic Node-only benchmark of the Editor's actual searchProjection helper.
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'
import { searchProjection } from '../apps/desktop/src/projection-search.ts'

console.log(`Node ${process.version}; ${process.platform} ${process.arch}`)
console.log('segments,query,matches,median_ms,p95_ms')
for (const count of [1000, 5000, 10000, 20000, 50000]) {
  const projection = { normalizationVersion: 1, segments: Array.from({ length: count }, (_, i) => ({
    id: String(i), startMs: i * 1000, endMs: i * 1000 + 900,
    units: [{ text: i % 2 ? 'سلام دنیا' : 'Hello world', join: false }],
  })) }
  for (const [query, expected] of [['سلام', Math.floor(count / 2)], ['missing', 0]]) {
    for (let i = 0; i < 5; i++) assert.equal(searchProjection(projection, query).length, expected)
    const samples = []
    for (let i = 0; i < 30; i++) {
      const start = performance.now()
      const results = searchProjection(projection, query)
      samples.push(performance.now() - start)
      assert.equal(results.length, expected)
    }
    samples.sort((a, b) => a - b)
    console.log(`${count},${query},${expected},${samples[15].toFixed(3)},${samples[28].toFixed(3)}`)
  }
}
