import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('PCM playback seeks in samples, schedules at the requested speed, and cancels pending reads', async () => {
  const originalAudio = globalThis.AudioContext
  const nodes = []
  class FakeAudioContext {
    currentTime = 3
    destination = {}
    async resume() {}
    createBuffer(_channels, length, sampleRate) {
      const data = new Float32Array(length)
      return { duration: length / sampleRate, getChannelData: () => data, data }
    }
    createBufferSource() {
      const node = { playbackRate: { value: 1 }, connect() {}, disconnect() { this.disconnected = true }, stop() { this.stopped = true }, start(time) { this.startTime = time } }
      nodes.push(node)
      return node
    }
  }
  globalThis.AudioContext = FakeAudioContext
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const { PcmPlayer } = await server.ssrLoadModule('/src/pcm-player.ts')
    const reads = [], updates = [], errors = []
    const pcm = new Int16Array([32767, -32768, 0, 16384])
    const player = new PcmPlayer(async sample => { reads.push(sample); return pcm.buffer }, () => 20, () => false, value => updates.push(value), error => errors.push(error))
    await player.play(2.5, 1.5)
    assert.deepEqual(reads, [40000])
    assert.equal(nodes[0].playbackRate.value, 1.5)
    assert.equal(nodes[0].startTime, 3)
    assert.deepEqual(Array.from(nodes[0].buffer.data), [32767 / 32768, -1, 0, 0.5])
    assert.deepEqual(updates, [2.5])
    player.stop()
    assert.equal(nodes[0].stopped, true)
    assert.equal(nodes[0].disconnected, true)
    assert.deepEqual(errors, [])

    let finishRead
    const delayed = new PcmPlayer(() => new Promise(resolve => { finishRead = resolve }), () => 1, () => false, () => assert.fail('stale read updated playback'), () => assert.fail('stale read ended playback'))
    const pending = delayed.play(0, 1)
    await Promise.resolve()
    delayed.stop()
    finishRead(pcm.buffer)
    await pending
    assert.equal(nodes.length, 1)

    const failures = []
    const broken = new PcmPlayer(async () => new ArrayBuffer(0), () => 1, () => false, () => {}, error => failures.push(error))
    await broken.play(0, 1)
    assert.match(String(failures[0]), /Playback buffer unavailable/)
    broken.stop()

    // A later read can fail while an earlier source is still scheduled. Failure
    // must stop that source before reporting the error to the caller.
    const originalSetTimeout = globalThis.setTimeout
    const originalClearTimeout = globalThis.clearTimeout
    let nextPump
    globalThis.setTimeout = callback => { nextPump = callback; return 123 }
    globalThis.clearTimeout = () => {}
    try {
      let calls = 0
      const reported = []
      const interrupted = new PcmPlayer(async () => {
        if (calls++ === 0) return pcm.buffer
        throw new Error('read failed')
      }, () => 1, () => false, () => {}, error => reported.push(error))
      await interrupted.play(0, 1)
      const playingNode = nodes.at(-1)
      nextPump()
      await new Promise(resolve => originalSetTimeout(resolve, 0))
      assert.equal(playingNode.stopped, true)
      assert.equal(playingNode.disconnected, true)
      assert.match(String(reported[0]), /read failed/)
      assert.equal(reported.length, 1)
    } finally {
      globalThis.setTimeout = originalSetTimeout
      globalThis.clearTimeout = originalClearTimeout
    }
  } finally {
    await server.close()
    if (originalAudio === undefined) delete globalThis.AudioContext
    else globalThis.AudioContext = originalAudio
  }
})
