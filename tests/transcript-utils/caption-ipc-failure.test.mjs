import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('store serializes caption snapshots, retries failures and cleans up across restart', async () => {
  const previous = { localStorage: globalThis.localStorage, document: globalThis.document }
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  globalThis.document = { documentElement: { style: { setProperty() {} } } }
  let mainChannel
  const calls = []
  let inFlight = 0
  globalThis.__captionFailureMock = {
    async invoke(name, args) {
      if (name === 'caption_register') mainChannel = args.channel
      if (name === 'caption_publish') {
        inFlight++
        return new Promise((resolve, reject) => calls.push({ snapshot: args.snapshot, resolve: () => { inFlight--; resolve() }, reject: () => { inFlight--; reject(new Error('simulated failure')) } }))
      }
      return {}
    },
  }
  const server = await createServer({
    configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] }, ssr: { noExternal: ['@tauri-apps/api'] },
    plugins: [{ name: 'mock-caption-ipc', enforce: 'pre', resolveId(id) {
      if (id === '@tauri-apps/api/core') return '\0caption-failure-core'
    }, load(id) {
      if (id === '\0caption-failure-core') return 'export class Channel { onmessage = () => {} }; export const isTauri = () => true; export const invoke = (...args) => globalThis.__captionFailureMock.invoke(...args)'
    } }],
  })
  const tick = () => new Promise(resolve => setImmediate(resolve))
  try {
    const store = await server.ssrLoadModule('/src/store.ts')
    await store.start()
    store.captionTarget.value = 'fa'
    store.captionTarget.value = 'en'
    assert.equal(calls.length, 1)
    calls[0].resolve(); await tick()
    assert.equal(calls.length, 2)
    assert.equal(calls[1].snapshot.target, 'en')
    calls[1].reject()
    await new Promise(resolve => setTimeout(resolve, 150))
    assert.equal(calls.length, 3, 'last snapshot is retried without a new update')
    assert.equal(calls[2].snapshot.target, 'en')
    store.stop()
    const restart = store.start()
    await restart
    assert.equal(calls.length, 4, 'restart publishes without waiting for old IPC completion')
    calls[2].resolve(); await tick()
    assert.equal(calls.length, 4)
    assert.equal(calls[3].snapshot.target, 'en')
    calls[3].resolve(); await tick()
    while (inFlight) { calls.at(-1).resolve(); await tick() }
    const originalError = console.error
    const errors = []
    console.error = (...args) => errors.push(args)
    try {
      mainChannel.onmessage({ type: 'ready' })
      const initial = calls.length - 1
      calls[initial].reject(); await new Promise(resolve => setTimeout(resolve, 150))
      calls[initial + 1].reject(); await new Promise(resolve => setTimeout(resolve, 350))
      calls[initial + 2].reject(); await tick()
      assert.equal(errors.length, 1, 'exhausted retries are observable')
      assert.equal(store.captionPublishFailed.value, true)
      const { createElement } = await import('react')
      const { renderToStaticMarkup } = await import('react-dom/server')
      const documentStub = globalThis.document
      delete globalThis.document
      const live = await server.ssrLoadModule('/src/views/LiveView.tsx')
      globalThis.document = documentStub
      for (const [locale, message, button] of [['en', 'Could not update the caption window', 'Retry caption update'], ['fa', 'به‌روزرسانی پنجرهٔ زیرنویس انجام نشد', 'تلاش دوباره برای به‌روزرسانی زیرنویس']]) {
        store.settings.locale = locale
        const html = renderToStaticMarkup(createElement(live.default))
        assert.ok(html.includes(message)); assert.ok(html.includes(button)); assert.match(html, /aria-live="polite"/)
      }
      // Locale changes may enqueue newer snapshots; settle the latest one.
      await tick()
      while (inFlight) { calls.at(-1).resolve(); await tick() }
      assert.equal(store.captionPublishFailed.value, false, 'a successful latest update clears the warning')
      mainChannel.onmessage({ type: 'ready' })
      const first = calls.length - 1
      calls[first].reject(); await new Promise(resolve => setTimeout(resolve, 150))
      calls[first + 1].reject(); await new Promise(resolve => setTimeout(resolve, 350))
      calls[first + 2].reject(); await tick()
      assert.equal(store.captionPublishFailed.value, true)
      store.retryCaptionPublish()
      assert.equal(store.captionPublishFailed.value, true, 'retry does not prematurely hide the warning')
      assert.equal(calls.at(-1).snapshot.locale, 'fa')
      calls.at(-1).resolve(); await tick()
      assert.equal(store.captionPublishFailed.value, false)
      mainChannel.onmessage({ type: 'ready' })
      calls.at(-1).reject(); await tick()
      const count = calls.length
      store.stop()
      await new Promise(resolve => setTimeout(resolve, 150))
      assert.equal(calls.length, count, 'stop cancels scheduled retry')
      assert.equal(store.captionPublishFailed.value, false)
    } finally { console.error = originalError; store.stop() }
  } finally {
    await server.close()
    delete globalThis.__captionFailureMock
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  }
})
