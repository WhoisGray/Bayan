import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const saved = { localStorage: globalThis.localStorage, document: globalThis.document, window: globalThis.window, isTauri: globalThis.isTauri }
let server, history, store, ai, i18n, calls, reply, asr
const settle = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const named = name => calls.filter(([command]) => command === name).map(([, args]) => args)
before(async () => {
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  globalThis.isTauri = true
  const callbacks = new Map()
  globalThis.window = { confirm: () => true, __TAURI_INTERNALS__: {
    transformCallback(callback) { const id = callbacks.size + 1; callbacks.set(id, callback); return id },
    unregisterCallback() {},
    // Serialized like the real bridge, so a call keeps what was sent at that moment.
    async invoke(command, args) {
      if (command === 'transcribe_file') { let index = 0; asr = message => callbacks.get(args.channel.id)({ index: index++, message }); return }
      if (!command.startsWith('history_')) return command === 'ffmpeg_status' ? { available: false, version: null } : {}
      calls.push([command, JSON.parse(JSON.stringify(args ?? {}))])
      return reply(command, args)
    },
  } }
  server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  store = await server.ssrLoadModule('/src/store.ts')
  history = await server.ssrLoadModule('/src/history.ts')
  ai = await server.ssrLoadModule('/src/ai.ts')
  i18n = await server.ssrLoadModule('/src/i18n.ts')
  await server.ssrLoadModule('/src/views/HistoryView.tsx')
  await server.ssrLoadModule('/src/views/EditorView.tsx')
  await server.ssrLoadModule('/src/components/HistorySetting.tsx')
  globalThis.document = { documentElement: { style: { setProperty() {} } } }
  await store.start()
})
after(async () => {
  store.stop()
  await server.close()
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value }
})
beforeEach(async () => {
  store.clearTranscript()
  store.status.value = { state: 'idle' }
  await settle(350)
  calls = []; reply = () => null
})

/** Plays one file transcription through the real message channel. */
async function transcribe(name, words, end = { state: 'idle', code: 'done' }) {
  await store.action('transcribe_file')
  asr({ type: 'start', payload: { kind: 'file', name } })
  asr({ type: 'status', payload: { state: 'processing' } })
  asr({ type: 'event', payload: { type: 'language', lang: 'en' } })
  asr({ type: 'event', payload: { type: 'commit', words: words.map((text, i) => ({ text, start: i, end: i + 1, join: false })) } })
  await settle()
  const before = calls.length
  asr({ type: 'status', payload: end })
  await settle()
  return before
}

test('nothing is saved while history is off, even if it is turned on afterwards', async () => {
  history.history.enabled = false
  await transcribe('a.mp3', ['hello'])
  await history.setHistoryEnabled(true)
  store.edits.value = { s1w1: 'bye' }
  await settle(350)
  assert.deepEqual(calls.map(([command]) => command), ['history_set_enabled'])
})

test('a session is saved once when it finishes, then its edits and summary follow', async () => {
  history.history.enabled = true
  assert.equal(await transcribe('meeting.mp3', ['hello', 'world']), 0)
  const [{ session }] = named('history_save')
  assert.deepEqual({ ...session, id: '' }, { id: '', title: 'meeting.mp3', source: 'file', language: 'en', durationMs: 2000,
    segments: [{ id: 's1', startMs: 0, endMs: 2000, words: [{ id: 's1w1', text: 'hello', startMs: 0, endMs: 1000 }, { id: 's1w2', text: 'world', startMs: 1000, endMs: 2000 }] }] })
  assert.equal(history.history.savedId, session.id)
  await settle(350)
  store.edits.value = { s1w1: 'hi' }
  await settle()
  store.edits.value = { s1w1: 'hey' }
  await settle(350)
  Object.assign(ai.summary, { id: 'run', text: 'par' })
  await settle(350)
  Object.assign(ai.summary, { id: '', text: 'full', truncated: true })
  await settle(350)
  assert.equal(named('history_save').length, 1)
  assert.deepEqual(named('history_update').map(({ id, revision }) => { assert.equal(id, session.id); return revision }), [
    { edits: [], editedText: 'hello world', summary: null },
    { edits: [{ sourceIds: ['s1w1'], text: 'hey' }], editedText: 'hey world', summary: null },
    { edits: [{ sourceIds: ['s1w1'], text: 'hey' }], editedText: 'hey world', summary: { text: 'full', truncated: true } },
  ])
})

test('an edit made just before a new session still belongs to the old one', async () => {
  history.history.enabled = true
  await transcribe('one.mp3', ['one'])
  await settle(350)
  store.edits.value = { s1w1: 'first' }
  await settle()
  await transcribe('two.mp3', ['two'])
  await settle(350)
  const [one, two] = named('history_save').map(({ session }) => session.id)
  assert.notEqual(one, two)
  const updates = named('history_update')
  assert.deepEqual(updates.filter(({ id }) => id === one).map(({ revision }) => revision.editedText), ['one', 'first'])
  assert.deepEqual(updates.filter(({ id }) => id === two).map(({ revision }) => revision.editedText), ['two'])
})

test('a session that ended with an error is kept, and a failed save is reported and can be retried', async () => {
  history.history.enabled = true
  let fail = true
  reply = command => { if (command === 'history_save' && fail) throw 'busy'; return null }
  await transcribe('a.mp3', ['partly'], { state: 'error', message: 'decoder' })
  await settle()
  assert.equal(named('history_save').length, 1)
  assert.deepEqual([history.history.error, history.history.savedId], ['history_error_busy', ''])
  const { default: Editor } = await server.ssrLoadModule('/src/views/EditorView.tsx')
  store.settings.locale = 'en'
  assert.match(renderToStaticMarkup(createElement(Editor)), /Another copy of Bayan[^<]*<button[^>]*>.*Try again/)
  fail = false
  history.retrySave()
  await settle(10)
  assert.equal(named('history_save').length, 2)
  assert.deepEqual([history.history.error, history.history.savedId !== ''], ['', true])
})

const stored = { id: 'old', title: 'Old', source: 'live', language: 'fa', segments: [{ id: 's1', startMs: 0, endMs: 900, words: [{ id: 'a', text: 'سلام', startMs: 0, endMs: 400 }, { id: 'b', text: 'دنیا', startMs: 400, endMs: 900 }] }],
  edits: [{ sourceIds: ['a', 'b'], text: 'درود' }], summary: { text: 'خلاصه', truncated: true } }

test('opening restores words, edits and summary without writing them back', async () => {
  history.history.enabled = true
  reply = command => command === 'history_get' ? stored : null
  await history.openSession('old', () => assert.fail('nothing to replace'))
  await settle(350)
  assert.equal(store.view.value, 'editor')
  assert.equal(store.exportSelected('txt', 'original').trim(), 'سلام دنیا')
  assert.equal(store.exportSelected('txt', 'edited').trim(), 'درود')
  assert.deepEqual([ai.summary.text, ai.summary.truncated, store.audio.seconds], ['خلاصه', true, 0])
  assert.deepEqual(calls.map(([command]) => command), ['history_get'])
  store.edits.value = {}
  await settle(350)
  assert.deepEqual(named('history_update')[0], { id: 'old', revision: { edits: [], editedText: 'سلام دنیا', summary: { text: 'خلاصه', truncated: true } } })
  // Deleting the open session keeps its text on screen and never saves it again.
  await history.deleteSession('old')
  store.edits.value = { a: 'x' }
  await settle(350)
  assert.deepEqual([named('history_update').length, named('history_save').length, store.committed.value.length], [1, 0, 1])
})

test('opening asks before replacing unsaved text, and refuses damaged data or a running session', async () => {
  history.history.enabled = false
  await transcribe('a.mp3', ['unsaved'])
  await history.openSession('old', () => false)
  assert.deepEqual(calls, [])
  reply = () => ({ ...stored, edits: [{ sourceIds: ['missing'], text: 'x' }] })
  await assert.rejects(history.openSession('old', () => true))
  assert.equal(store.exportSelected('txt', 'original').trim(), 'unsaved')
  store.status.value = { state: 'recording' }
  await assert.rejects(history.openSession('old', () => true), error => history.historyErrorKey(error) === 'history_error_active')
})

test('error codes have text in both languages and the screens show the right state', async () => {
  for (const code of ['invalid_input', 'too_large', 'disabled', 'not_found', 'unsafe_location', 'newer_version', 'busy', 'settings_failed']) {
    assert.equal(history.historyErrorKey(code), `history_error_${code}`)
    for (const locale of ['en', 'fa']) { store.settings.locale = locale; assert.ok(i18n.t(history.historyErrorKey(code)).length > 10) }
  }
  for (const unknown of ['constructor', new Error('/private/path')]) assert.equal(history.historyErrorKey(unknown), 'history_error_storage_failed')
  const { default: View } = await server.ssrLoadModule('/src/views/HistoryView.tsx')
  const { default: Setting } = await server.ssrLoadModule('/src/components/HistorySetting.tsx')
  history.history.enabled = false
  store.settings.locale = 'fa'
  assert.match(renderToStaticMarkup(createElement(View)), /تاریخچه خاموش است/)
  store.settings.locale = 'en'
  const setting = () => renderToStaticMarkup(createElement(Setting))
  assert.match(setting(), /aria-checked="false"/)
  assert.match(setting(), /not encrypted/)
  history.history.enabled = true
  assert.match(setting(), /aria-checked="true"/)
  assert.doesNotMatch(renderToStaticMarkup(createElement(View)), /History is off/)
  assert.match(i18n.formatDate(0), /19(69|70)/)
})
