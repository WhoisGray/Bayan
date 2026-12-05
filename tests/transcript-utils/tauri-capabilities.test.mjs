import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const capability = async name => JSON.parse(await readFile(new URL(`../../apps/desktop/src-tauri/capabilities/${name}.json`, import.meta.url), 'utf8'))

test('window capabilities grant only the required core APIs', async () => {
  const main = await capability('default')
  const captions = await capability('captions')
  assert.deepEqual(main.windows, ['main'])
  assert.deepEqual(captions.windows, ['captions'])
  assert.deepEqual(main.permissions, [
    'core:window:allow-set-title',
    'core:resources:allow-close',
    'updater:allow-check',
    'updater:allow-download',
    'updater:allow-install',
    'process:allow-restart',
  ])
  assert.deepEqual(captions.permissions, ['core:window:allow-close'])
})
