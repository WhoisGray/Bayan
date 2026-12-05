import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DICTIONARY_STORAGE_KEY, exportDictionary } from '../../packages/transcript-utils/dictionary.ts'
import { DICTIONARY_BACKUP_KEY, DICTIONARY_DAMAGED_KEY, inspectDictionary, recoverDictionary, writeDictionary } from '../../packages/transcript-utils/dictionary-recovery.ts'

const entry = { id: '1', spoken: 'گیت هاب', replacement: 'GitHub', language: 'mixed', enabled: true, caseSensitive: false }
function memory(initial = {}) {
  const data = new Map(Object.entries(initial))
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }
}

test('invalid, truncated, invalid-schema, missing fields and duplicate IDs remain untouched', () => {
  const invalids = ['{broken', '{"entries":[', '{}', '{"entries":[{"id":"1"}]}', JSON.stringify({ entries: [entry, { ...entry, spoken: 'other' }] })]
  for (const raw of invalids) {
    const storage = memory({ [DICTIONARY_STORAGE_KEY]: raw })
    const state = inspectDictionary(storage)
    assert.equal(state.kind, 'unreadable')
    assert.throws(() => writeDictionary(storage, []))
    assert.equal(storage.getItem(DICTIONARY_STORAGE_KEY), raw)
  }
})

test('import and restore preserve damaged data and survive restart', () => {
  const valid = exportDictionary([entry])
  const storage = memory({ [DICTIONARY_STORAGE_KEY]: '{broken', [DICTIONARY_BACKUP_KEY]: valid })
  const state = inspectDictionary(storage)
  assert.equal(state.backupAvailable, true)
  assert.deepEqual(recoverDictionary(storage, state, 'backup'), [entry])
  assert.equal(storage.getItem(DICTIONARY_DAMAGED_KEY), '{broken')
  assert.deepEqual(inspectDictionary(storage), { kind: 'ready', entries: [entry] })
  storage.setItem(DICTIONARY_STORAGE_KEY, '{again')
  recoverDictionary(storage, inspectDictionary(storage), 'import', valid)
  assert.equal(storage.getItem(`${DICTIONARY_DAMAGED_KEY}.1`), '{again')
  assert.deepEqual(inspectDictionary(storage).entries, [entry])
})

test('failed validation or archive write cannot overwrite damaged data', () => {
  const storage = memory({ [DICTIONARY_STORAGE_KEY]: '{broken' })
  const state = inspectDictionary(storage)
  assert.throws(() => recoverDictionary(storage, state, 'import', '{bad'))
  storage.setItem = () => { throw new Error('quota') }
  assert.throws(() => recoverDictionary(storage, state, 'reset'), /quota/)
  assert.equal(storage.getItem(DICTIONARY_STORAGE_KEY), '{broken')
})

test('normal saves retain the preceding valid version', () => {
  const storage = memory()
  writeDictionary(storage, [entry])
  writeDictionary(storage, [])
  assert.deepEqual(JSON.parse(storage.getItem(DICTIONARY_BACKUP_KEY)).entries, [entry])
})
