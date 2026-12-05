import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('caption queue coalesces updates, discards stale results, retries errors and closes', async () => {
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const { createCaptionQueue } = await server.ssrLoadModule('/src/caption-queue.ts')
    let current = { original: 'first', translationTarget: 'fa' }
    const pending = [], results = [], errors = [], busy = []
    const queue = createCaptionQueue({ current: () => current, delay: 1,
      translate: (text, target) => new Promise((resolve, reject) => pending.push({ text, target, resolve, reject })),
      onResult: value => results.push(value), onError: value => errors.push(value), onBusy: value => busy.push(value) })
    const tick = () => new Promise(resolve => setTimeout(resolve, 15))
    queue.schedule(); await tick()
    assert.equal(pending.length, 1)
    current = { ...current, original: 'second' }; queue.schedule(); await tick()
    current = { ...current, original: 'latest' }; queue.schedule()
    assert.equal(pending.length, 1)
    pending[0].resolve('stale'); await tick()
    assert.deepEqual(results, [])
    assert.equal(pending.length, 2)
    assert.equal(pending[1].text, 'latest')
    pending[1].reject('service_offline'); await tick()
    assert.deepEqual(errors, ['service_offline'])
    queue.schedule(); await tick(); assert.equal(pending.length, 2)
    queue.reset(); queue.schedule(); await tick(); assert.equal(pending.length, 3)
    pending[2].resolve('translated'); await tick()
    assert.deepEqual(results, ['translated'])
    current = { original: 'new', translationTarget: 'en' }; queue.reset(); queue.schedule(); await tick()
    assert.equal(pending.length, 4)
    // Reset while the same request is in flight must invalidate it and retry,
    // even if the scheduled timer already fired while the queue was busy.
    queue.reset(); queue.schedule(); await tick()
    assert.equal(pending.length, 4)
    pending[3].resolve('invalidated'); await tick()
    assert.equal(pending.length, 5)
    assert.equal(pending[4].text, 'new')
    assert.deepEqual(results, ['translated'])
    queue.close(); pending[4].resolve('after close'); await tick()
    assert.deepEqual(results, ['translated'])
    assert.deepEqual(busy, [true, false, true, false, true, false, true, false, true])
  } finally { await server.close() }
})
