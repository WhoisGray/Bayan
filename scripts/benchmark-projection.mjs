import { performance } from 'node:perf_hooks'
import { projectTranscript } from '../packages/transcript-utils/projection.ts'
import { IncrementalProjector } from '../packages/transcript-utils/incremental-projection.ts'

const entries = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), spoken: `phrase${i}`, replacement: `term${i}`, language: 'en', enabled: true, caseSensitive: false }))
const config = { normalization: true, dictionary: true, options: { mode: 'general', digits: 'preserve' }, entries, edits: [] }
for (const count of [1000, 10000, 50000]) {
  const words = Array.from({ length: count }, (_, i) => ({ id: `w${i}`, text: i % 20 ? 'كلمه' : `phrase${i % 1000}`, startMs: i * 10, endMs: i * 10 + 10 }))
  const transcript = { segments: [{ id: 's', startMs: 0, endMs: count * 10, words }] }
  let start = performance.now()
  const normalized = projectTranscript(transcript, 'normalized', config)
  const projectionMs = performance.now() - start
  start = performance.now()
  projectTranscript(transcript, 'edited', { ...config, edits: [{ sourceIds: [words[Math.floor(count / 2)].id], text: 'edit' }] })
  const editMs = performance.now() - start
  const segments = []
  for (let i = 0; i < words.length; i += 20) segments.push({ id: `s${i}`, startMs: i * 10, endMs: Math.min(i + 20, count) * 10, words: words.slice(i, i + 20) })
  const projector = new IncrementalProjector()
  projector.project({ segments }, 'normalized', config, 1)
  const next = { id: 'next', startMs: count * 10, endMs: count * 10 + 10, words: [{ id: 'next-word', text: 'هاب', startMs: count * 10, endMs: count * 10 + 10 }] }
  segments.push(next)
  start = performance.now()
  const updated = projector.project({ segments }, 'normalized', config, 1)
  const incrementalMs = performance.now() - start
  start = performance.now()
  const full = projectTranscript({ segments }, 'normalized', config)
  const fullAppendMs = performance.now() - start
  if (JSON.stringify(updated) !== JSON.stringify(full)) throw new Error('Incremental result differs from full projection')
  console.log(JSON.stringify({ words: count, dictionaryEntries: entries.length, projectionMs: +projectionMs.toFixed(2), editMs: +editMs.toFixed(2), fullAppendMs: +fullAppendMs.toFixed(2), incrementalMs: +incrementalMs.toFixed(2), units: normalized.segments[0].units.length }))
}
