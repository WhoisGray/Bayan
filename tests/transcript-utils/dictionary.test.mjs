import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyDictionary, exportDictionary, importDictionary, loadDictionary, saveDictionary, validateDictionary } from '../../packages/transcript-utils/dictionary.ts'

const entry = (id, spoken, replacement, options = {}) => ({ id, spoken, replacement, language: 'mixed', enabled: true, caseSensitive: false, ...options })

test('matches phrases, honors case and word boundaries, and chooses longest overlap', () => {
  const entries = [entry('1', 'گیت هاب', 'GitHub'), entry('2', 'گیت', 'git'), entry('3', 'codex', 'Codex', { caseSensitive: true }), entry('4', 'hidden', 'x', { enabled: false })]
  assert.equal(applyDictionary('گیت هاب، گیت GitHub codex CODEX hidden', entries), 'GitHub، git GitHub Codex CODEX hidden')
  assert.equal(applyDictionary('prefixcodex codex_suffix codex!', entries), 'prefixcodex codex_suffix Codex!')
  assert.equal(applyDictionary('گیت\u200cهاب گیت  هاب', entries), 'گیت\u200cهاب GitHub')
})

test('replacements are not applied recursively', () => {
  assert.equal(applyDictionary('alpha beta', [entry('a', 'alpha', 'beta'), entry('b', 'beta', 'alpha')]), 'beta alpha')
})

test('validates imports, detects duplicates, and round trips through storage', () => {
  const entries = [entry('one', 'كلمه', 'کلمه'), entry('two', 'Type Script', 'TypeScript')]
  assert.deepEqual(importDictionary(exportDictionary(entries)), entries)
  assert.throws(() => validateDictionary({ entries: [...entries, entry('three', 'کلمه', 'duplicate')] }), /Duplicate/)
  assert.throws(() => importDictionary('{bad'))
  assert.throws(() => importDictionary(JSON.stringify({ entries: [entry('x', 'abc', '', {})] })), /Invalid/)
  let saved = null
  const storage = { getItem: () => saved, setItem: (_key, value) => { saved = value } }
  assert.deepEqual(loadDictionary(storage), [])
  saveDictionary(storage, entries)
  assert.deepEqual(loadDictionary(storage), entries)
  assert.throws(() => saveDictionary({ setItem() { throw Error('quota') } }, entries), /quota/)
})
