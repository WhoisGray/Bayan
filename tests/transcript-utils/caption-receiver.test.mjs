import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
const { createCaptionReceiver, createCaptionRegistrationQueue } = await server.ssrLoadModule('/src/caption-receiver.ts')
process.on('exit', () => { void server.close() })
const snapshot = { text: 'a', committed: '', speechLanguage: 'auto', target: 'original', status: { state: 'recording' }, locale: 'en', font: 'vazirmatn' }
const message = (epoch, revision, payload = snapshot) => ({ type: 'snapshot', epoch, revision, snapshot: payload })

test('fences epochs and revisions; invalid messages cannot advance the fence', () => {
  const received = []
  const receiver = createCaptionReceiver(value => received.push(value.text))
  for (const value of [null, {}, message(0, 1), message(1.5, 1), message(1, -1), message(1, Number.MAX_SAFE_INTEGER + 1), message(100, 1, { ...snapshot, status: null }), message(100, 1, { ...snapshot, font: 'bad' }), { ...message(100, 1), type: 'ready' }]) receiver.receive(value)
  receiver.receive(message(1, 0, { ...snapshot, text: 'first' }))
  receiver.receive(message(1, 0, { ...snapshot, text: 'duplicate' }))
  receiver.receive(message(1, 2, { ...snapshot, text: 'second' }))
  receiver.receive(message(1, 1, { ...snapshot, text: 'old' }))
  receiver.receive(message(2, 0, { ...snapshot, text: 'new epoch' }))
  receiver.receive(message(1, 999, { ...snapshot, text: 'old epoch' }))
  receiver.close()
  receiver.receive(message(3, 1, { ...snapshot, text: 'closed' }))
  assert.deepEqual(received, ['first', 'second', 'new epoch'])
})

test('strict-mode replay unregisters pending registration before replacing it', async () => {
  const register = createCaptionRegistrationQueue()
  const events = []
  let resolveFirst
  const pending = new Promise(resolve => { resolveFirst = resolve })
  const cleanupFirst = register(async () => { events.push('register 1'); await pending }, async () => { events.push('unregister 1') }, assert.fail)
  await Promise.resolve()
  cleanupFirst()
  const cleanupSecond = register(async () => { events.push('register 2') }, async () => { events.push('unregister 2') }, assert.fail)
  resolveFirst()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(events, ['register 1', 'unregister 1', 'register 2'])
  cleanupSecond()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(events, ['register 1', 'unregister 1', 'register 2', 'unregister 2'])
  await server.close()
})
