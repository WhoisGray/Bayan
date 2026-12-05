import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wordBoundaryKey } from '../../apps/desktop/src/playback-position.ts'

test('playback selector changes when overlapping words start or end', () => {
  const words = [{ startMs: 0, endMs: 2000 }, { startMs: 1000, endMs: 3000 }]
  assert.deepEqual([500, 1500, 2500, 3000].map(time => wordBoundaryKey(words, time)), ['1:0', '2:0', '2:1', '2:2'])
})
