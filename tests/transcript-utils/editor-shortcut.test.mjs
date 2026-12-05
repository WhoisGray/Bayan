import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isEditorSearchShortcut } from '../../apps/desktop/src/editor-shortcut.ts'

const base = { key: 'f', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 70, defaultPrevented: false, target: null }
test('editor search shortcut supports control and command without extra modifiers', () => {
  assert.equal(isEditorSearchShortcut(base), true)
  assert.equal(isEditorSearchShortcut({ ...base, ctrlKey: false, metaKey: true, key: 'F' }), true)
  for (const changes of [{ ctrlKey: false }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { key: 'g' }, { defaultPrevented: true }, { isComposing: true }, { keyCode: 229 }]) {
    assert.equal(isEditorSearchShortcut({ ...base, ...changes }), false)
  }
})
test('editor search shortcut does not steal editable focus', () => {
  assert.equal(isEditorSearchShortcut({ ...base, target: { isContentEditable: true } }), false)
  assert.equal(isEditorSearchShortcut({ ...base, target: { closest: () => ({}) } }), false)
  assert.equal(isEditorSearchShortcut({ ...base, target: { closest: () => null } }), true)
})
