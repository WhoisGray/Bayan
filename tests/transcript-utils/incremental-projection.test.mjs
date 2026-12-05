import { test } from 'node:test'
import assert from 'node:assert/strict'
import { IncrementalProjector } from '../../packages/transcript-utils/incremental-projection.ts'
import { projectTranscript } from '../../packages/transcript-utils/projection.ts'

const entries = [{ id: 'gh', spoken: 'گیت هاب', replacement: 'GitHub', language: 'mixed', enabled: true, caseSensitive: false }]
const config = { normalization: true, dictionary: true, options: { mode: 'general', digits: 'preserve' }, entries, edits: [] }
const segment = (i, text) => ({ id: `s${i}`, startMs: i * 200, endMs: i * 200 + 100, words: [{ id: `w${i}`, text, startMs: i * 200, endMs: i * 200 + 100 }] })

test('incremental updates match full projection while preserving unchanged segment identities', () => {
  const projector = new IncrementalProjector(), segments = Array.from({ length: 100 }, (_, i) => segment(i, 'سلام'))
  let transcript = { segments }
  const first = projector.project(transcript, 'normalized', config, 1)
  segments.push(segment(100, 'گیت'))
  let next = projector.project(transcript, 'normalized', config, 1)
  assert.deepEqual(next, projectTranscript(transcript, 'normalized', config))
  assert.equal(next.segments[0], first.segments[0])
  segments.push(segment(101, 'هاب'))
  next = projector.project(transcript, 'normalized', config, 1)
  assert.deepEqual(next, projectTranscript(transcript, 'normalized', config))
  assert.equal(next.segments[100].units[0].text, 'GitHub')
  assert.deepEqual(next.segments[100].units[0].sourceIds, ['w100', 'w101'])
  transcript = { segments: segments.slice(0, -1).concat(segment(101, 'دیگر')) }
  assert.deepEqual(projector.project(transcript, 'normalized', config, 1), projectTranscript(transcript, 'normalized', config))
  const changed = { ...config, entries: [] }
  assert.deepEqual(projector.project(transcript, 'normalized', changed, 2), projectTranscript(transcript, 'normalized', changed))
  const edited = { ...changed, edits: [{ sourceIds: ['w0'], text: 'edited' }] }
  assert.deepEqual(projector.project(transcript, 'edited', edited, 3), projectTranscript(transcript, 'edited', edited))
  projector.clear()
  assert.equal(projector.result, undefined)
  assert.deepEqual(projector.snapshots, [])
  assert.deepEqual(projector.project({ segments: [] }, 'edited', edited, 3).segments, [])
})

test('edits, settings, and provisional replacement invalidate correctly', () => {
  const projector = new IncrementalProjector(), segments = Array.from({ length: 50 }, (_, i) => segment(i, 'سلام'))
  segments.push(segment(50, 'گیت'), segment(51, 'هاب'))
  const edit = { ...config, edits: [{ sourceIds: ['w50', 'w51'], text: 'manual' }] }
  const first = projector.project({ segments }, 'edited', edit, 'edit')
  segments.push(segment(52, 'partial'))
  assert.deepEqual(projector.project({ segments }, 'edited', edit, 'edit'), projectTranscript({ segments }, 'edited', edit))
  assert.equal(first.segments[50].units[0].text, 'manual')
  segments[52] = segment(52, 'replacement')
  assert.deepEqual(projector.project({ segments }, 'edited', edit, 'edit'), projectTranscript({ segments }, 'edited', edit))
  const digits = { ...edit, options: { ...edit.options, digits: 'persian' } }
  const invalidated = projector.project({ segments }, 'edited', digits, 'digits')
  assert.notEqual(invalidated.segments[0], first.segments[0])
  assert.deepEqual(invalidated, projectTranscript({ segments }, 'edited', digits))
})

test('keeps a phrase intact when the trailing cut intersects an existing long replacement', () => {
  const long = 'a'.repeat(100)
  const custom = { ...config, entries: [{ ...entries[0], spoken: `${long} word`, replacement: 'matched' }] }
  const segments = [segment(0, long), segment(1, 'word')]
  const projector = new IncrementalProjector()
  projector.project({ segments }, 'normalized', custom, 1)
  segments.push(segment(2, 'next'))
  assert.deepEqual(projector.project({ segments }, 'normalized', custom, 1), projectTranscript({ segments }, 'normalized', custom))
})

test('prefix-overlapping phrases and cross-segment cuts remain equivalent over successive appends', () => {
  const custom = { ...config, entries: [
    { ...entries[0], id: 'short', spoken: 'a b', replacement: 'short' },
    { ...entries[0], id: 'long', spoken: 'a b c', replacement: 'long' },
    { ...entries[0], id: 'overlap', spoken: 'b c d', replacement: 'overlap' },
  ] }
  const projector = new IncrementalProjector(), segments = []
  const sequence = [...Array(100).fill('x'), 'a', 'b', 'c', 'd', ...Array(40).fill('x'), 'a', 'b', 'c', ...Array(30).fill('x')]
  sequence.forEach((word, i) => {
    segments.push(segment(i, word))
    assert.deepEqual(projector.project({ segments }, 'normalized', custom, 'v1'), projectTranscript({ segments }, 'normalized', custom), `append ${i}`)
  })
})

test('joined words, punctuation and changing provisional segments match full projection', () => {
  const projector = new IncrementalProjector(), segments = []
  const variants = ['گیت', 'هاب', 'a', 'b', 'c', '.', 'سلام', 'x']
  let seed = 179
  const random = () => { seed = (seed * 48271) % 2147483647; return seed }
  for (let i = 0; i < 180; i++) {
    const next = segment(i, variants[random() % variants.length])
    next.words[0].join = random() % 5 === 0
    segments.push(next)
    assert.deepEqual(projector.project({ segments }, 'normalized', config, 1), projectTranscript({ segments }, 'normalized', config), `step ${i}`)
    if (i % 13 === 0) {
      const provisional = [...segments, segment(i + 1, 'گیت')]
      assert.deepEqual(projector.project({ segments: provisional }, 'normalized', config, 1), projectTranscript({ segments: provisional }, 'normalized', config))
      assert.deepEqual(projector.project({ segments }, 'normalized', config, 1), projectTranscript({ segments }, 'normalized', config))
    }
  }
})
