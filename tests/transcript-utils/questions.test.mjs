import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'

const root = new URL('../../apps/desktop/src/', import.meta.url)

async function sources(dir = root) {
  const files = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir)
    if (entry.isDirectory()) files.push(...await sources(url))
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(url)
  }
  return files
}

// window.confirm answers false at once in the macOS webview, so a second file could never be chosen.
test('questions use the app dialog, not window.confirm or a system pop-up', async () => {
  for (const file of await sources()) {
    const text = await readFile(file, 'utf8')
    assert.doesNotMatch(text, /window\.confirm\s*\(/, file.pathname)
  }
  // The macOS pop-up is drawn by another process and reported OK for a cancelled question.
  assert.doesNotMatch(await readFile(new URL('../src-tauri/src/main.rs', root), 'utf8'), /MessageDialog/)
  const app = await readFile(new URL('App.tsx', root), 'utf8')
  const actions = app.slice(app.indexOf('<Dialog open={question.open}'))
  assert.ok(actions.indexOf("{t('cancel')}") < actions.indexOf("{t('ok')}"), 'Cancel comes first, so it gets the initial focus')
})
