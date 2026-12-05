import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computed, reactive, ref, subscribe } from '../../apps/desktop/src/react-store.ts'

test('shared state reports batched nested mutations and exposes current derived values', async () => {
  const items = ref([])
  const settings = reactive({ language: 'en' })
  const count = computed(() => items.value.length)
  let calls = 0
  const off = subscribe(() => calls++)
  items.value.push({ text: 'first' })
  items.value[0].text = 'changed'
  settings.language = 'fa'
  assert.equal(count.value, 1)
  await Promise.resolve()
  assert.equal(calls, 1)
  off()
  items.value = []
  await Promise.resolve()
  assert.equal(calls, 1)
})
