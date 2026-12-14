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
  globalThis.window = { __TAURI_INTERNALS__: {
    transformCallback(callback) { const id = callbacks.size + 1; callbacks.set(id, callback); return id },
    unregisterCallback() {},
    // Serialized like the real bridge, so a call keeps what was sent at that moment.
    async invoke(command, args) {
      if (command === 'transcribe_file') { let index = 0; asr = message => callbacks.get(args.channel.id)({ index: index++, message }); return }
      if (!/^(history|speakers)_/.test(command)) return command === 'ffmpeg_status' ? { available: false, version: null } : {}
      calls.push([command, JSON.parse(JSON.stringify(args ?? {}))])
      return reply(command, args)
    },
  } }
  server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  store = await server.ssrLoadModule('/src/store.ts')
  const { subscribe } = await server.ssrLoadModule('/src/react-store.ts')
  subscribe(() => { if (store.question.open) store.answerQuestion(true) })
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
  assert.deepEqual({ ...session, id: '' }, { id: '', title: 'meeting.mp3', source: 'file', language: 'en', durationMs: 2000, speakers: {},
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
    { edits: [], editedText: 'hello world', summary: null, segments: null, speakers: {} },
    { edits: [{ sourceIds: ['s1w1'], text: 'hey' }], editedText: 'hey world', summary: null, segments: null, speakers: {} },
    { edits: [{ sourceIds: ['s1w1'], text: 'hey' }], editedText: 'hey world', summary: { text: 'full', truncated: true }, segments: null, speakers: {} },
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
  assert.deepEqual(named('history_update')[0], { id: 'old', revision: { edits: [], editedText: 'سلام دنیا', summary: { text: 'خلاصه', truncated: true }, segments: null, speakers: {} } })
  // Deleting the open session keeps its text on screen and never saves it again.
  await history.deleteSession('old')
  store.edits.value = { a: 'x' }
  await settle(350)
  assert.deepEqual([named('history_update').length, named('history_save').length, store.committed.value.length], [1, 0, 1])
})

/** Two channels that are recognized side by side. */
async function conversation(kind = 'file') {
  await store.action('transcribe_file')
  const word = (text, start, end) => ({ text, start, end, join: false })
  const hear = (speaker, type, ...words) => asr({ type: 'event', speaker, payload: type === 'commit' ? { type, words } : { type, open: words, tail: [] } })
  asr({ type: 'start', payload: { kind, name: 'call.wav' } })
  asr({ type: 'status', payload: { state: 'processing' } })
  hear(0, 'partial', word('hel', 0, 1)); hear(1, 'partial', word('hi', 0.5, 1))
  assert.deepEqual([store.partial.value.map(w => w.text), store.exportSelected('txt', 'original', true).trim()], [['hel', 'hi'], 'hel\n\nhi'])
  hear(0, 'commit', word('hello', 0, 1))
  assert.deepEqual(store.partial.value.map(w => w.text), ['hi'], 'the other speaker keeps their provisional words')
  hear(0, 'commit', word('bye', 2, 3)); hear(1, 'commit', word('hi', 0.5, 1.5))
  store.renameSpeaker('sp1', 'Too early')
  asr({ type: 'status', payload: { state: 'idle', code: 'done' } })
  await settle(350)
}
const text = () => store.exportSelected('txt', 'original').trim().split('\n\n')

test('speakers can be renamed, changed and merged, every step can be undone, and history follows', async () => {
  history.history.enabled = true
  store.settings.locale = 'en'
  await conversation()
  const first = ['Speaker 1: hello', 'Speaker 2: hi', 'Speaker 1: bye']
  assert.deepEqual([text(), store.separateChannels.value], [first, true])
  store.setDisplayEdit({ id: 's1w1', sourceIds: ['s1w1'] }, 'hey')
  store.renameSpeaker('sp1', '  Sara\n')
  const renamed = ['Sara: hello', 'Speaker 2: hi', 'Sara: bye']
  assert.deepEqual(text(), renamed)
  await settle(350)
  const last = () => named('history_update').at(-1).revision
  assert.deepEqual([last().segments, last().speakers.sp1.name], [null, 'Sara'], 'a rename does not resend the words')
  const [hello, hi] = store.committed.value.map(segment => segment.id)
  store.setSegmentSpeaker(hello)
  store.setSegmentSpeaker(hi, 'sp1')
  const changed = ['Speaker 3: hello', 'Sara: hi', 'Sara: bye']
  assert.deepEqual(text(), changed)
  store.mergeSpeakers('sp1', 'sp3')
  assert.deepEqual([text(), Object.keys(store.speakers.value)], [['Speaker 3: hello', 'Speaker 3: hi', 'Speaker 3: bye'], ['sp2', 'sp3']])
  await settle(350)
  assert.deepEqual(last().segments.map(segment => segment.speakerId), ['sp3', 'sp3', 'sp3'])
  for (const expected of [changed, ['Speaker 3: hello', 'Speaker 2: hi', 'Sara: bye'], renamed, first]) { store.undoDisplayEdit(); assert.deepEqual(text(), expected) }
  assert.match(store.exportSelected('txt', 'edited'), /^Speaker 1: hey\n/)
  store.undoDisplayEdit()
  assert.match(store.exportSelected('txt', 'edited'), /^Speaker 1: hello\n/)
  for (let i = 0; i < 5; i++) store.redoDisplayEdit()
  assert.match(store.exportSelected('txt', 'edited'), /^Speaker 3: hey\n/)
  store.undoDisplayEdit()
  store.renameSpeaker('sp3', ' '); store.renameSpeaker('sp9', 'x'); store.setSegmentSpeaker(hello, 'sp3'); store.setSegmentSpeaker('none', 'sp2'); store.mergeSpeakers('sp3', 'sp3')
  assert.equal(store.canRedoEdit.value, true, 'calls that change nothing keep the redo step')
  assert.deepEqual(text(), changed)
})

test('turns found in the audio split segments in one undoable step', async () => {
  history.history.enabled = false
  store.settings.locale = 'fa'
  await transcribe('a.mp3', ['one', 'two', 'three'])
  store.setDisplayEdit({ id: 's1w2', sourceIds: ['s1w2'] }, 'TWO')
  store.applyTurns([{ startMs: 0, endMs: 1000, speaker: 0 }, { startMs: 1000, endMs: 3000, speaker: 1 }])
  assert.deepEqual(store.exportSelected('txt', 'edited').trim().split('\n\n'), ['گویندهٔ ۱: one', 'گویندهٔ ۲: TWO three'])
  store.undoDisplayEdit()
  assert.deepEqual([store.exportSelected('txt', 'edited').trim(), Object.keys(store.speakers.value)], ['one TWO three', []])
  store.settings.locale = 'en'
})

test('the speaker model is downloaded only after the user agrees, and late results are dropped', async () => {
  history.history.enabled = false
  const { detection, detectSpeakers, downloadModel, detectionErrorKey } = await server.ssrLoadModule('/src/speaker-detection.ts')
  const { default: DetectSpeakers } = await server.ssrLoadModule('/src/components/DetectSpeakers.tsx')
  const names = () => calls.map(([command]) => command)
  const shown = () => renderToStaticMarkup(createElement(DetectSpeakers))
  let ready = false, result = [{ startMs: 0, endMs: 1000, speaker: 0 }, { startMs: 1000, endMs: 3000, speaker: 1 }]
  reply = command => {
    if (command === 'speakers_model') return { ready, host: 'github.com', bytes: 8414314 }
    if (command === 'speakers_download') { ready = true; return null }
    return result
  }
  await transcribe('a.mp3', ['one', 'two', 'three'])
  assert.equal(shown(), '', 'nothing to offer without audio')
  store.audio.seconds = 3
  assert.ok(shown().includes('Detect speakers'))
  await downloadModel()
  assert.deepEqual(names(), [], 'no download without the question')
  await detectSpeakers()
  assert.deepEqual([names(), detection.asking.host, detection.state], [['speakers_model'], 'github.com', ''])
  detection.asking = null
  await downloadModel()
  assert.deepEqual(names(), ['speakers_model'], 'declined')
  await detectSpeakers()
  await downloadModel()
  assert.deepEqual(names(), ['speakers_model', 'speakers_model', 'speakers_download', 'speakers_model', 'speakers_detect'])
  assert.deepEqual(text(), ['Speaker 1: one', 'Speaker 2: two three'])
  result = []
  await detectSpeakers()
  assert.deepEqual([detection.message, text().length], ['detect_none', 2])
  reply = () => Promise.reject('offline')
  await detectSpeakers()
  assert.deepEqual([detection.message, detection.state], ['detect_error_offline', ''])
  reply = command => { if (command === 'speakers_model') return { ready, host: '', bytes: 0 }; store.clearTranscript(); return [{ startMs: 0, endMs: 9000, speaker: 0 }] }
  await detectSpeakers()
  assert.deepEqual(store.speakers.value, {})
  for (const code of ['busy', 'no_audio', 'models_missing', 'timed_out', 'download_failed', 'wrong_file', 'storage_failed']) {
    assert.equal(detectionErrorKey(code), `detect_error_${code}`)
    for (const locale of ['en', 'fa']) { store.settings.locale = locale; assert.ok(i18n.t(`detect_error_${code}`)) }
  }
  store.settings.locale = 'en'
  assert.equal(detectionErrorKey({}), 'detect_error_detection_failed')
})

test('in a meeting the microphone is me and the system is the others', async () => {
  history.history.enabled = true
  store.settings.locale = 'en'
  await conversation('meeting')
  assert.deepEqual(text(), ['Me: hello', 'Others: hi', 'Me: bye'])
  for (const [locale, options, meeting] of [['en', 'Speaker options', 'Record a meeting'], ['fa', 'گزینه‌های گوینده', 'ضبط جلسه']]) {
    store.settings.locale = locale
    const live = renderToStaticMarkup(createElement((await server.ssrLoadModule('/src/views/LiveView.tsx')).default))
    assert.equal(live.match(/<bdi>Others<\/bdi>/g).length, 1)
    assert.ok(live.includes(meeting))
    assert.equal(renderToStaticMarkup(createElement((await server.ssrLoadModule('/src/views/EditorView.tsx')).default)).split(`title="${options}"`).length - 1, 3)
  }
  store.settings.locale = 'en'
  const [{ session }] = named('history_save')
  assert.deepEqual([session.source, session.durationMs, session.speakers.sp2.name], ['meeting', 3000, 'Others'])
  // The saved session opens with the same speakers, and opening writes nothing.
  const transcript = JSON.parse(store.exportSelected('json', 'original'))
  reply = command => command === 'history_get' ? { ...stored, source: 'meeting', segments: session.segments, speakers: session.speakers, edits: [] } : null
  calls = []
  await history.openSession('old', () => true)
  await settle(350)
  assert.deepEqual(JSON.parse(store.exportSelected('json', 'original')).speakers, transcript.speakers)
  assert.deepEqual(calls.map(([command]) => command), ['history_get'])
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
