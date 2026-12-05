import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('React home actions render translated Glisse buttons', async () => {
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const { HomeActions } = await server.ssrLoadModule('/src/components/HomeActions.tsx')
    const html = renderToStaticMarkup(createElement(HomeActions, { live: 'گفتار زنده', file: 'Open file', onLive() {}, onFile() {} }))
    assert.match(html, /گفتار زنده/)
    assert.match(html, /Open file/)
    assert.equal((html.match(/<button\b/g) || []).length, 2)
  } finally {
    await server.close()
  }
})

test('React settings renders the existing language and font choices', async () => {
  const previous = globalThis.localStorage
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const { SettingsReact } = await server.ssrLoadModule('/src/views/SettingsReact.tsx')
    const html = renderToStaticMarkup(createElement(SettingsReact))
    assert.match(html, /فارسی/)
    assert.match(html, /English/)
    assert.equal((html.match(/role="radio"/g) || []).length >= 8, true)
    assert.match(html, /type="range"/)
  } finally {
    await server.close()
    if (previous === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previous
  }
})
