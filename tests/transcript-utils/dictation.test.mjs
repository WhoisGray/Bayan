import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { dictationText, shortcutFromKeys, shortcutLabel } from '../../apps/desktop/src/dictation-text.ts'

const words = (...texts) => texts.map((text, i) => ({ text, start: i, end: i + 1, join: false }))
const plain = { normalization: true, dictionary: true, options: { mode: 'general', digits: 'preserve' }, entries: [] }
const entry = (spoken, replacement) => ({ id: spoken, spoken, replacement, language: 'mixed', enabled: true, caseSensitive: false })

test('dictated text gets Smart Text and the dictionary on one line', () => {
  const options = { ...plain, options: { mode: 'general', digits: 'persian' }, entries: [entry('by an', 'Bayan')] }
  assert.equal(dictationText([words('i', 'use', 'by', 'an'), words('كتاب', '12')], options).text, 'I use Bayan کتاب ۱۲')
  assert.equal(dictationText([words('hello', ',', 'world')], plain).text, 'hello, world')
  assert.equal(dictationText([[{ text: 'hel', start: 0, end: 1, join: false }, { text: 'lo', start: 1, end: 2, join: true }]], plain).text, 'hello')
})
test('dictated text stays as recognized when both options are off, and empty speech stays empty', () => {
  const off = { ...plain, normalization: false, dictionary: false, entries: [entry('use', 'X')] }
  assert.equal(dictationText([words('i', 'use', '12')], off).text, 'i use 12')
  assert.deepEqual(dictationText([], plain), { text: '', segments: [] })
  assert.equal(dictationText([words(' ')], plain).text, '')
})
test('shortcuts are read from physical keys, so the layout does not matter', () => {
  const keys = (code, key, ...held) => ({ code, key, ctrlKey: held.includes('c'), altKey: held.includes('a'), shiftKey: held.includes('s'), metaKey: held.includes('m') })
  assert.equal(shortcutFromKeys(keys('KeyD', 'ی', 'c', 's')), 'Control+Shift+KeyD')
  assert.equal(shortcutFromKeys(keys('Space', ' ', 'a', 'm')), 'Alt+Super+Space')
  assert.equal(shortcutFromKeys(keys('ShiftLeft', 'Shift', 's')), undefined)
  assert.equal(shortcutFromKeys(keys('', 'x')), undefined)
  assert.equal(shortcutLabel('Control+Shift+KeyD', true), '⌃ ⇧ D')
  assert.equal(shortcutLabel('Control+Alt+Digit1', false), 'Ctrl + Alt + 1')
})

const saved = { localStorage: globalThis.localStorage, document: globalThis.document, window: globalThis.window, isTauri: globalThis.isTauri }
const status = { enabled: true, shortcut: 'Control+Shift+Space', mode: 'hold', saveHistory: false, shortcutReady: true, accessibility: false, wayland: false }
let Settings, Indicator, HomeDictation, barHeights, server, store, history, dictation, i18n, calls, ask, fail
const settle = () => new Promise(resolve => setTimeout(resolve, 5))
const named = name => calls.filter(([command]) => command === name).map(([, args]) => args)
before(async () => {
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  globalThis.isTauri = true
  const callbacks = new Map()
  globalThis.window = { addEventListener() {}, removeEventListener() {}, __TAURI_INTERNALS__: {
    transformCallback(callback) { const id = callbacks.size + 1; callbacks.set(id, callback); return id },
    unregisterCallback() {},
    async invoke(command, args) {
      calls.push([command, JSON.parse(JSON.stringify(args ?? {}))])
      if (command === fail) throw 'storage_failed'
      if (command === 'dictation_connect') { let index = 0; ask = message => callbacks.get(args.channel.id)({ index: index++, message }); return status }
      if (command === 'dictation_save') return { ...status, ...args.settings }
      return {}
    },
  } }
  calls = []
  server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  store = await server.ssrLoadModule('/src/store.ts')
  history = await server.ssrLoadModule('/src/history.ts')
  i18n = await server.ssrLoadModule('/src/i18n.ts')
  dictation = await server.ssrLoadModule('/src/dictation.ts')
  Settings = (await server.ssrLoadModule('/src/components/DictationSettings.tsx')).default
  ;({ default: Indicator, barHeights } = await server.ssrLoadModule('/src/views/DictationIndicator.tsx'))
  ;({ HomeDictation } = await server.ssrLoadModule('/src/components/HomeDictation.tsx'))
  globalThis.document = { documentElement: { style: { setProperty() {} } } }
  store.settings.locale = 'en'
  dictation.startDictation()
  await settle()
})
after(async () => {
  await server.close()
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value }
})
beforeEach(() => { calls = []; fail = ''; history.history.enabled = false })

test('a dictation is answered without touching the transcript on screen or history', async () => {
  store.committed.value = [{ id: 's1', startMs: 0, endMs: 1, words: [{ id: 's1w1', text: 'open', startMs: 0, endMs: 1 }] }]
  store.edits.value = { s1w1: 'edited' }
  history.history.enabled = true
  ask({ id: 7, groups: [words('i', 'am', 'here')], saveHistory: false })
  await settle()
  assert.deepEqual(named('dictation_text'), [{ id: 7, text: 'I am here' }])
  assert.equal(named('history_save').length, 0)
  assert.equal(store.committed.value[0].words[0].text, 'open')
  store.clearTranscript()
})
test('a dictation is saved only when both history and the dictation option are on', async () => {
  ask({ id: 8, groups: [words('secret')], saveHistory: true })
  await settle()
  assert.equal(named('history_save').length, 0)
  history.history.enabled = true
  ask({ id: 9, groups: [words('kept')], saveHistory: true })
  ask({ id: 10, groups: [], saveHistory: true })
  await settle()
  const [{ session }, ...more] = named('history_save')
  assert.equal(more.length, 0)
  assert.deepEqual([session.title, session.source, session.segments[0].words[0].text], ['Dictation', 'live', 'kept'])
  fail = 'history_save'
  ask({ id: 11, groups: [words('still typed')], saveHistory: true })
  await settle()
  assert.equal(named('dictation_text').at(-1).text, 'still typed')
})
test('settings change one value at a time and the tray follows the language', async () => {
  await dictation.saveDictationSettings({ mode: 'toggle' })
  assert.deepEqual(named('dictation_save')[0].settings, { enabled: true, shortcut: 'Control+Shift+Space', mode: 'toggle', saveHistory: false })
  store.settings.locale = 'fa'
  await settle()
  const [{ locale, labels }] = named('dictation_connect')
  assert.deepEqual([locale, labels.quit], ['fa', 'خروج از بیان'])
})
test('the voice bars are flat in silence, move with the voice and stay inside the window', () => {
  assert.equal(new Set(barHeights(0, 3)).size, 1)
  assert.notDeepEqual(barHeights(.8, 1), barHeights(.8, 1.1))
  for (let second = 0; second < 5; second += .05) assert.ok(barHeights(1, second).every(height => height >= .14 && height <= 1))
})
test('the home card offers the step that is missing', () => {
  store.settings.locale = 'en'
  store.runtime.value = { os: 'macos', architecture: 'arm64', logicalCores: 1, engineReady: true }
  for (const [change, shown, hidden] of [
    [{ enabled: false }, ['home_dictation_off', 'home_dictation_turn_on'], 'dictation_access_open'],
    [{}, ['dictation_access_missing', 'dictation_access_open'], 'home_dictation_turn_on'],
    [{ accessibility: true, shortcutReady: false }, ['dictation_shortcut_taken'], 'dictation_access_open'],
    [{ accessibility: true, mode: 'toggle' }, ['home_dictation_toggle'], 'dictation_access_open'],
  ]) {
    Object.assign(dictation.dictation, status, { loaded: true }, change)
    const html = renderToStaticMarkup(createElement(HomeDictation)).replaceAll('&amp;', '&')
    for (const key of shown) assert.ok(html.includes(i18n.t(key)), key)
    assert.ok(!html.includes(i18n.t(hidden)), hidden)
  }
})
test('settings and the indicator render in both languages', async () => {
  store.runtime.value = { os: 'macos', architecture: 'arm64', logicalCores: 1, engineReady: true }
  Object.assign(dictation.dictation, status, { loaded: true, wayland: true, shortcutReady: false })
  for (const locale of ['en', 'fa']) {
    store.settings.locale = locale
    const html = renderToStaticMarkup(createElement(Settings)).replaceAll('&amp;', '&')
    for (const key of ['dictation_setting', 'dictation_access_missing', 'dictation_wayland', 'dictation_shortcut_taken', 'dictation_history_off']) assert.ok(html.includes(i18n.t(key)), key)
    assert.match(html, /⌃ ⇧ Space/)
    assert.ok(renderToStaticMarkup(createElement(Indicator)).includes(i18n.t('dictation_starting')))
  }
  dictation.dictation.enabled = false
  assert.doesNotMatch(renderToStaticMarkup(createElement(Settings)), /⌃/)
  await settle()
})
