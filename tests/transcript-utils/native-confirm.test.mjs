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
test('desktop questions use the native dialog, not window.confirm', async () => {
  for (const file of await sources()) {
    const text = await readFile(file, 'utf8')
    assert.doesNotMatch(text, /window\.confirm\s*\(/, file.pathname)
  }
  const main = await readFile(new URL('../src-tauri/src/main.rs', root), 'utf8')
  assert.match(main, /fn confirm_replace\(window: tauri::WebviewWindow[^)]*\)[^{]*\{\s*authorize_command\(window\.label\(\), CommandWindow::Main\)\?;/)
  // A dialog without a parent is a pop-up from another macOS process, which answered OK when cancelled.
  assert.match(main, /MessageDialog::new\(\)\.set_parent\(&window\)/)
  assert.match(main, /generate_handler!\[[^\]]*confirm_replace/)
})
