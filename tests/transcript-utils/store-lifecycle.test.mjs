import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('pending native registrations are released on stop and restart registers once', async () => {
  const previous = { localStorage: globalThis.localStorage, document: globalThis.document, window: globalThis.window }
  globalThis.localStorage = { getItem: key => key === 'sttban.settings.v1' ? '{"fastFiles":"yes","fastWorkers":0}' : null, setItem: () => {} }
  globalThis.document = { documentElement: { style: { setProperty() {} } } }
  let confirmReplacement = false
  // A window.confirm here would be ignored: the store must ask through the app's own dialog.
  globalThis.window = { confirm: () => { throw new Error('window.confirm is a no-op in the macOS webview') } }
  const active = new Set()
  let resolveFirst
  let calls = 0
  let failName
  const channels = []
  const commands = []
  const fileWorkers = []
  const noise = []
  globalThis.__sttbanEventMock = {
    invoke: async (name, args) => {
      commands.push(name)
      if (name === 'transcribe_file') fileWorkers.push(args.workers)
      if (name === 'set_noise_reduction') noise.push(args.enabled)
      if (name === 'caption_register') {
        calls++
        const entry = { id: args.id, channel: args.channel }
        active.clear(); active.add(entry)
        if (calls === 1) await new Promise(resolve => { resolveFirst = resolve })
      }
      if (name === 'caption_unregister') for (const entry of active) if (entry.id === args.id) active.delete(entry)
      if (name === 'runtime_info' && failName === name) throw new Error('registration failed')
      if (args?.channel && name !== 'caption_register') channels.push(args.channel)
      return {}
    },
  }
  const server = await createServer({
    configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] }, ssr: { noExternal: ['@tauri-apps/api'] },
    plugins: [{ name: 'mock-tauri', enforce: 'pre', resolveId(id) {
      if (id === '@tauri-apps/api/event') return '\0test-event'
      if (id === '@tauri-apps/api/core') return '\0test-core'
    }, load(id) {
      if (id === '\0test-event') return 'export const listen = (...args) => globalThis.__sttbanEventMock.listen(...args); export const emitTo = (...args) => globalThis.__sttbanEventMock.emitTo(...args)'
      if (id === '\0test-core') return 'export class Channel { onmessage = () => {} }; export const isTauri = () => true; export const invoke = (...args) => globalThis.__sttbanEventMock.invoke(...args)'
    } }],
  })
  try {
    const store = await server.ssrLoadModule('/src/store.ts')
    const { subscribe } = await server.ssrLoadModule('/src/react-store.ts')
    const asked = []
    subscribe(() => { if (store.question.open) { asked.push(store.question.title); store.answerQuestion(confirmReplacement) } })
    const first = store.start()
    await store.action('start_recording')
    assert.equal(commands.includes('start_recording'), false)
    store.stop()
    resolveFirst()
    await first
    assert.equal(active.size, 0)
    await store.start()
    assert.equal(active.size, 1)
    const captionChannel = [...active][0].channel
    store.captionTarget.value = 'fa'
    captionChannel.onmessage({ type: 'use-original' })
    assert.equal(store.captionTarget.value, 'original')
    await store.action('start_recording')
    assert.equal(commands.filter(name => name === 'start_recording').length, 1)
    await store.start()
    assert.equal(active.size, 1)
    const dispatch = (type, payload) => channels.at(-1).onmessage({ type, payload })
    dispatch('start', { kind: 'live' })
    dispatch('event', { type: 'partial', open: [{ text: 'draft', start: 0, end: 1 }], tail: [] })
    dispatch('event', { type: 'commit', words: [{ text: 'final', start: 0, end: 1 }] })
    dispatch('status', { state: 'idle', code: 'done' })
    assert.equal(store.source.value, 'live')
    assert.equal(store.partial.value.length, 0)
    assert.equal(store.transcript.value.segments[0].words[0].text, 'final')
    assert.equal(store.status.value.code, 'done')
    const firstChannel = channels.at(-1)
    await store.action('transcribe_file')
    assert.equal(channels.at(-1), firstChannel, 'declining replacement does not open the picker')
    assert.equal(store.transcript.value.segments[0].words[0].text, 'final')
    assert.equal(store.statusOwner.value, 'live')
    for (const command of ['start_recording', 'start_system', 'start_meeting']) {
      const before = commands.filter(name => name === command).length
      await store.action(command)
      assert.equal(commands.filter(name => name === command).length, before, `${command} asks before replacing a transcript`)
    }
    await store.askToClear()
    assert.equal(store.transcript.value.segments[0].words[0].text, 'final', 'declining keeps the transcript')
    assert.equal(asked.length, 5)
    const replaced = store.ask('first', '')
    const latest = store.ask('second', '')
    store.answerQuestion(true)
    assert.deepEqual([await replaced, await latest], [false, true], 'a newer question cancels the older one')
    confirmReplacement = true
    await store.action('transcribe_file')
    const pickerChannel = channels.at(-1)
    assert.deepEqual([store.source.value, store.statusOwner.value], ['live', 'file'], 'the status belongs to the picker before a file replaces the transcript')
    assert.deepEqual([store.settings.fastFiles, store.settings.fastWorkers], [true, 4], 'damaged settings fall back to defaults')
    assert.deepEqual(fileWorkers, [4], 'Fast mode is on by default')
    store.settings.fastWorkers = 2
    await store.action('transcribe_file')
    store.settings.fastFiles = false
    await store.action('transcribe_file')
    assert.deepEqual(fileWorkers, [4, 2, 0], 'zero workers selects the normal mode')
    const stopNoise = store.syncNoiseReduction()
    store.settings.fontSize = 20
    store.settings.noiseReduction = true
    await Promise.resolve()
    stopNoise()
    store.settings.noiseReduction = false
    assert.deepEqual(noise, [false, true], 'noise reduction is off by default and sent only when it changes')
    channels.at(-1).onmessage({ type: 'status', payload: { state: 'idle', code: 'cancelled' } })
    pickerChannel.onmessage({ type: 'status', payload: { state: 'error', code: 'picker-error' } })
    assert.equal(store.status.value.code, 'picker-error')
    pickerChannel.onmessage({ type: 'status', payload: { state: 'loading', code: 'choose_file' } })
    firstChannel.onmessage({ type: 'event', payload: { type: 'language', lang: 'fa' } })
    assert.equal(store.currentLanguage.value, 'fa')
    pickerChannel.onmessage({ type: 'status', payload: { state: 'idle', code: 'cancelled' } })
    assert.equal(store.transcript.value.segments[0].words[0].text, 'final', 'picker cancellation preserves transcript')
    await store.action('start_recording')
    const nextChannel = channels.at(-1)
    nextChannel.onmessage({ type: 'start', payload: { kind: 'live' } })
    firstChannel.onmessage({ type: 'event', payload: { type: 'language', lang: 'stale' } })
    pickerChannel.onmessage({ type: 'start', payload: { kind: 'file' } })
    pickerChannel.onmessage({ type: 'status', payload: { state: 'error', code: 'stale-picker' } })
    assert.notEqual(store.status.value.code, 'stale-picker')
    assert.equal(store.currentLanguage.value, '')
    assert.equal(store.source.value, 'live')
    nextChannel.onmessage({ type: 'status', payload: { state: 'idle', code: 'done' } })
    nextChannel.onmessage({ type: 'event', payload: { type: 'commit', words: [{ text: 'gone', start: 0, end: 1 }] } })
    await store.askToClear()
    assert.equal(store.hasTranscript.value, false)
    const oldChannel = nextChannel
    store.stop()
    oldChannel.onmessage({ type: 'status', payload: { state: 'error', code: 'stale' } })
    assert.equal(store.status.value.code, 'done')
    assert.equal(active.size, 0)
    failName = 'runtime_info'
    await store.start()
    assert.equal(active.size, 0)
    assert.equal(store.status.value.state, 'error')
    await store.action('start_recording')
    assert.equal(commands.filter(name => name === 'start_recording').length, 2)
    failName = undefined
    await store.start()
    assert.equal(active.size, 1)
    store.stop()
  } finally {
    await server.close()
    delete globalThis.__sttbanEventMock
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  }
})
