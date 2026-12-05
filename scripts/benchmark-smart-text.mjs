import { performance } from 'node:perf_hooks'
import { normalizeText } from '../packages/transcript-utils/normalization.ts'
import { applyDictionary } from '../packages/transcript-utils/dictionary.ts'

const options = { mode: 'general', digits: 'persian' }
const entries = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), spoken: `phrase${i}`, replacement: `term${i}`, language: 'en', enabled: true, caseSensitive: false }))
for (const size of [1000, 10000, 50000]) {
  const text = Array.from({ length: size }, (_, i) => i % 20 === 0 ? `phrase${i % 1000}` : 'ميخوام').join(' ')
  const start = performance.now()
  const normalized = normalizeText(text, options)
  const afterNormalization = performance.now()
  const output = applyDictionary(normalized, entries)
  const end = performance.now()
  console.log(JSON.stringify({ words: size, dictionaryEntries: entries.length, normalizationMs: +(afterNormalization - start).toFixed(2), dictionaryMs: +(end - afterNormalization).toFixed(2), outputLength: output.length }))
}
