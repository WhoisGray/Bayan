import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const saved = { localStorage: globalThis.localStorage, document: globalThis.document, window: globalThis.window, isTauri: globalThis.isTauri }
let server, ai, store, i18n, calls, reply
before(async () => {
  globalThis.localStorage = { getItem: () => null, setItem: (_, value) => assert.doesNotMatch(value, /sk-secret/) }
  globalThis.isTauri = true
  const callbacks = new Map()
  globalThis.window = { __TAURI_INTERNALS__: {
    transformCallback(callback) { const id = callbacks.size + 1; callbacks.set(id, callback); return id },
    unregisterCallback() {},
    invoke(command, args) {
      calls.push([command, args])
      let index = 0
      const send = message => callbacks.get(args.channel.id)({ index: index++, message })
      return reply(command, args, send)
    },
  } }
  server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  ai = await server.ssrLoadModule('/src/ai.ts')
  store = await server.ssrLoadModule('/src/store.ts')
  i18n = await server.ssrLoadModule('/src/i18n.ts')
  // Glisse must load without a document, otherwise it tries to insert its styles.
  await server.ssrLoadModule('/src/views/EditorView.tsx')
  await server.ssrLoadModule('/src/components/AiConnection.tsx')
  globalThis.document = { documentElement: { style: { setProperty() {} } } }
})
after(async () => {
  await server.close()
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value }
})

const provider = over => ({ id: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'm', origin: 'https://openrouter.ai', local: false, keySaved: false, confirmed: false, ...over })

test('error codes map to text in both languages and unknown errors stay generic', () => {
  for (const code of ['offline', 'bad_key', 'model_missing', 'rate_limited', 'timed_out', 'consent_required', 'keychain_failed']) {
    assert.equal(ai.aiErrorKey(code), `ai_error_${code}`)
    for (const locale of ['en', 'fa']) { store.settings.locale = locale; assert.ok(i18n.t(ai.aiErrorKey(code)).length > 10) }
  }
  for (const unknown of ['constructor', 'secret detail', new Error('x'), undefined]) assert.equal(ai.aiErrorKey(unknown), 'ai_error_request_failed')
})

test('a summary streams, reports steps and ends with the full reply', async () => {
  calls = []
  let finish
  reply = (command, _, send) => new Promise(resolve => { send({ type: 'step', step: 2, total: 3 }); send({ type: 'delta', text: 'par' }); send({ type: 'delta', text: 'tial' }); finish = resolve })
  const done = ai.summarize('text', 'minutes', 'fa')
  await new Promise(resolve => setTimeout(resolve, 150))
  assert.deepEqual([ai.summary.text, ai.summary.step, ai.summary.total], ['partial', 2, 3])
  assert.ok(ai.summary.id)
  finish({ text: 'full', truncated: true })
  await done
  assert.deepEqual([ai.summary.id, ai.summary.text, ai.summary.truncated, ai.summary.error], ['', 'full', true, ''])
  const { channel, id, ...args } = calls[0][1]
  assert.deepEqual([calls[0][0], args], ['ai_summarize', { text: 'text', template: 'minutes', language: 'fa' }])
})

test('cancelling keeps the streamed text and shows no error; failures show their code', async () => {
  calls = []
  let fail
  reply = (command, _, send) => command === 'ai_cancel' ? (fail('cancelled'), Promise.resolve()) : new Promise((_, reject) => { send({ type: 'delta', text: 'half' }); fail = reject })
  let done = ai.summarize('text', 'short', 'same')
  const { id } = ai.summary
  await ai.cancelSummary()
  await done
  assert.deepEqual(calls[1], ['ai_cancel', { id }])
  assert.deepEqual([ai.summary.id, ai.summary.text, ai.summary.truncated, ai.summary.error], ['', 'half', true, ''])
  reply = () => Promise.reject('rate_limited')
  await ai.summarize('text', 'short', 'same')
  assert.deepEqual([ai.summary.error, ai.summary.text, ai.summary.truncated], ['ai_error_rate_limited', 'half', true], 'the earlier summary stays')
  reply = (command, _, send) => { send({ type: 'delta', text: 'new' }); return Promise.reject('offline') }
  await ai.summarize('text', 'short', 'same')
  assert.deepEqual([ai.summary.error, ai.summary.text], ['ai_error_offline', 'half'])
})

test('a new transcript cancels the running summary and ignores its late reply', async () => {
  calls = []
  let finish, send
  reply = (command, _, emit) => command === 'ai_summarize' ? new Promise(resolve => { finish = resolve; send = emit }) : Promise.resolve()
  const done = ai.summarize('old', 'short', 'same')
  store.clearTranscript()
  assert.equal(calls[1][0], 'ai_cancel')
  send({ type: 'delta', text: 'late' })
  finish({ text: 'late', truncated: false })
  await done
  assert.equal(ai.summary.text, '')
})

test('markdown renders the summary subset and leaves active content as text', async () => {
  const { Markdown } = await server.ssrLoadModule('/src/components/Markdown.tsx')
  const render = (source, dir = 'ltr') => renderToStaticMarkup(createElement(Markdown, { source, dir }))
  assert.equal(render('## Plan\nfirst **bold** `x`\nsecond\n\n- a\n  - *b*\n\n- [ ] c\n\n۲. دو\n3) three\n---\n```\n<x>\n```'),
    '<div class="markdown" dir="ltr" lang="en"><h3>Plan</h3><p>first <strong>bold</strong> <code dir="auto">x</code>\nsecond</p>'
    + '<ul><li>a</li><li style="margin-inline-start:1.2em"><em>b</em></li><li>☐ c</li></ul><ol><li value="2">دو</li><li value="3">three</li></ol><pre dir="ltr">&lt;x&gt;</pre></div>')
  const hostile = render('<img src=x onerror=alert(1)> [a](javascript:alert(1)) ![b](https://evil.example/?q=1)', 'rtl')
  assert.doesNotMatch(hostile, /<(img|a|script)\b/)
  assert.match(hostile, /dir="rtl"/)
  assert.match(render('```\nunclosed'), /<pre dir="ltr">unclosed<\/pre>/)
})

test('settings show the provider, the sending notice and no key', async () => {
  const { default: AiConnection } = await server.ssrLoadModule('/src/components/AiConnection.tsx')
  const render = () => renderToStaticMarkup(createElement(AiConnection))
  ai.aiSettings.value = { active: 'openrouter', providers: [provider({ keySaved: true })] }
  store.settings.locale = 'en'
  let html = render()
  assert.match(html, /Transcript text will be sent to <bdi dir="ltr">openrouter\.ai<\/bdi>/)
  assert.match(html, /Allow sending/)
  assert.match(html, /A key is saved/)
  const field = /<input[^>]*id="ai-key"[^>]*>/.exec(html)[0]
  assert.match(field, /type="password"/)
  assert.match(field, /value=""/)
  store.settings.locale = 'fa'
  assert.match(render(), /اجازهٔ ارسال/)
  ai.aiSettings.value = { active: 'ollama', providers: [provider({ id: 'ollama', local: true, baseUrl: 'http://127.0.0.1:11434/v1', origin: 'http://127.0.0.1:11434' })] }
  html = render()
  assert.doesNotMatch(html, /ai-notice/)
  assert.match(html, /Ollama/)
})

test('the editor offers the summary only with a transcript', async () => {
  const { default: Editor } = await server.ssrLoadModule('/src/views/EditorView.tsx')
  store.settings.locale = 'en'
  store.committed.value = []
  assert.doesNotMatch(renderToStaticMarkup(createElement(Editor)), /summary-panel/)
  store.committed.value = [{ id: 's', startMs: 0, endMs: 500, words: [{ id: 'w', text: 'hello', startMs: 0, endMs: 500 }] }]
  const html = renderToStaticMarkup(createElement(Editor))
  for (const label of ['Summarize', 'Summary type', 'Summary language']) assert.match(html, new RegExp(label))
})
