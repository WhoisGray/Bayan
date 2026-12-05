import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('timed out IPC cannot block newer revisions or affect restarted lifecycle', async () => {
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const { createCaptionPublisher } = await server.ssrLoadModule('/src/caption-publisher.ts')
    const calls = []; const errors = []; let successes = 0
    const publisher = createCaptionPublisher({
      publish: (value, revision) => new Promise((resolve, reject) => calls.push({ value, revision, resolve, reject })),
      onError: error => errors.push(error), onSuccess: () => successes++, timeoutMs: 20, retryDelays: [0],
    })
    const tick = () => new Promise(resolve => setImmediate(resolve))
    const waitFor = async predicate => {
      const deadline = Date.now() + 2000
      while (!predicate()) {
        if (Date.now() >= deadline) throw new Error('Timed out waiting for publisher state')
        await new Promise(resolve => setTimeout(resolve, 5))
      }
    }
    publisher.start(); publisher.enqueue('old')
    await waitFor(() => calls.length === 2)
    assert.equal(calls.length, 2); assert.ok(calls[1].revision > calls[0].revision)
    publisher.enqueue('newest')
    calls[1].resolve(); await tick()
    assert.equal(calls[2].value, 'newest')
    assert.ok(calls[2].revision > calls[1].revision)
    calls[0].resolve(); await tick(); assert.equal(successes, 0)
    publisher.stop(); publisher.start(); publisher.enqueue('restart')
    assert.ok(calls[3].revision > calls[2].revision)
    calls[2].reject(new Error('late')); await tick(); assert.equal(errors.length, 0)
    calls[3].resolve(); await tick(); assert.equal(successes, 1)
    publisher.stop()

    const stalledCalls = []; const stalledErrors = []
    const stalled = createCaptionPublisher({
      publish: (value, revision) => new Promise(resolve => stalledCalls.push({ value, revision, resolve })),
      onError: error => stalledErrors.push(error), timeoutMs: 10, retryDelays: [0, 0, 0],
    })
    stalled.start(); stalled.enqueue('stalled')
    await waitFor(() => stalledErrors.length > 0)
    assert.equal(stalledCalls.length, 2, 'detached requests have a fixed bound')
    stalled.stop(); stalled.start(); stalled.enqueue('after restart')
    assert.equal(stalledCalls.length, 2, 'restart cannot bypass the bound')
    stalledCalls[0].resolve(); await tick()
    assert.equal(stalledCalls.length, 3, 'a settled detached request frees a slot')
    stalled.stop(); stalledCalls[1].resolve(); stalledCalls[2].resolve(); await tick()
  } finally { await server.close() }
})
