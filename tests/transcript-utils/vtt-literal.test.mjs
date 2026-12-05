import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exportTranscript } from '../../packages/transcript-utils/index.ts'
import { projectTranscript } from '../../packages/transcript-utils/projection.ts'
import { exportProjection } from '../../packages/transcript-utils/projection-export.ts'

const raw = { segments: [{ id: 's', startMs: 0, endMs: 1000, words: [{ id: 'w', text: '<b>سلام &amp; hi</b>\nnext', startMs: 0, endMs: 1000 }] }] }
const config = { normalization: true, dictionary: false, options: { mode: 'general', digits: 'preserve' }, entries: [], edits: [] }

test('WebVTT exports retain literal transcript text instead of interpreting markup', () => {
  const expected = '&lt;b&gt;سلام &amp;amp; hi&lt;/b&gt; next'
  assert.match(exportTranscript(raw, 'vtt'), new RegExp(expected))
  for (const version of ['original', 'normalized', 'edited']) {
    const projection = projectTranscript(raw, version, config)
    assert.ok(exportProjection(raw, projection, 'vtt', version).includes(expected))
  }
  assert.ok(exportTranscript(raw, 'srt').includes('<b>سلام &amp; hi</b> next'))
  assert.ok(exportTranscript(raw, 'txt').includes(raw.segments[0].words[0].text))
})
