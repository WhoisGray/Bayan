import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('native listener registration survives StrictMode-style stop and restart', async () => {
  const old = { document: globalThis.document, localStorage: globalThis.localStorage }
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  globalThis.document = { documentElement: { style: { setProperty() {} } } }
  let release
  const active = new Set()
  const invocations = []
  let first = true
  globalThis.__sttWindowMock = {
    isTauri: () => true,
    invoke: async (command, args) => {
      invocations.push(command)
      if (command === 'caption_register') {
        active.clear(); active.add(args.id)
        if (first) { first = false; await new Promise(resolve => { release = resolve }) }
      }
      if (command === 'caption_unregister') active.delete(args.id)
      if (command === 'runtime_info') return { os: 'test', architecture: 'test', logicalCores: 1, engineReady: true }
      if (command === 'ffmpeg_status') return { available: false, version: null }
    },
  }
  const mock = {
    name: 'mock-tauri-window-api', enforce: 'pre',
    resolveId(id) { if (id === '@tauri-apps/api/core' || id === '@tauri-apps/api/event') return '\0test:' + id },
    load(id) {
      if (id === '\0test:@tauri-apps/api/core') return 'export class Channel { onmessage = () => {} }; export const invoke = (...a) => globalThis.__sttWindowMock.invoke(...a); export const isTauri = () => globalThis.__sttWindowMock.isTauri();'
      if (id === '\0test:@tauri-apps/api/event') return 'export const listen = (...a) => globalThis.__sttWindowMock.listen(...a); export const emitTo = (...a) => globalThis.__sttWindowMock.emitTo(...a);'
    },
  }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', plugins: [mock], ssr: { noExternal: ['@tauri-apps/api'] }, server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const store = await server.ssrLoadModule('/src/store.ts')
    const stale = store.start()
    await Promise.resolve()
    assert.equal(typeof release, 'function')
    await store.action('start_recording')
    assert.equal(invocations.includes('start_recording'), false)
    store.stop()
    const current = store.start()
    release()
    await stale
    await current
    assert.equal(active.size, 1)
    await store.action('start_recording')
    assert.equal(invocations.filter(value => value === 'start_recording').length, 1)
    store.stop()
    assert.equal(active.size, 0)
  } finally {
    await server.close()
    delete globalThis.__sttWindowMock
    if (old.document === undefined) delete globalThis.document; else globalThis.document = old.document
    if (old.localStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = old.localStorage
  }
})
