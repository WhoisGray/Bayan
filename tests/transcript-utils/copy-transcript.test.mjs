import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyTranscript } from '../../apps/desktop/src/components/copy-transcript.ts'

test('copy passes the selected export unchanged and reports success', async () => {
  let copied
  assert.equal(await copyTranscript(() => 'سلام\nhello', async text => { copied = text }), true)
  assert.equal(copied, 'سلام\nhello')
})

test('copy reports export failures, rejected writes and unavailable clipboard', async () => {
  let wrote = false
  assert.equal(await copyTranscript(() => { throw Error('invalid projection') }, async () => { wrote = true }), false)
  assert.equal(wrote, false)
  assert.equal(await copyTranscript(() => 'text', async () => { throw Error('denied') }), false)
  assert.equal(await copyTranscript(() => 'text', () => { throw TypeError('clipboard unavailable') }), false)
})
