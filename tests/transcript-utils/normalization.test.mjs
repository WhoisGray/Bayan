import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeText } from '../../packages/transcript-utils/normalization.ts'

const opts = { mode: 'general', digits: 'persian' }

test('normalizes Persian characters, spacing, punctuation and digits without formalizing speech', () => {
  assert.equal(normalizeText('ميخوام  فردا ساعت 10 برم شركت', opts), 'میخوام فردا ساعت ۱۰ برم شرکت')
  assert.equal(normalizeText('ميخواهم كلمه نیم‌فاصله ،سلام!خوبی؟', opts), 'میخواهم کلمه نیم‌فاصله، سلام! خوبی؟')
  assert.equal(normalizeText('می ‌ روم\n\nخوبه', opts), 'می‌روم\n\nخوبه')
  assert.equal(normalizeText('۱۲٣ 45', { ...opts, digits: 'english' }), '123 45')
  assert.equal(normalizeText('۱۲٣ 45', { ...opts, digits: 'preserve' }), '۱۲٣ 45')
})

test('protects technical content while normalizing surrounding text', () => {
  const input = 'سلام  10 https://example.com/a?q=12 a.b@example.com 192.168.1.1 /tmp/file-12.txt `x=1+2` TypeScript foo_bar\nnpm install foo@1.2.3'
  assert.equal(normalizeText(input, opts), 'سلام ۱۰ https://example.com/a?q=12 a.b@example.com 192.168.1.1 /tmp/file-12.txt `x=1+2` TypeScript foo_bar\nnpm install foo@1.2.3')
  assert.equal(normalizeText('i like NASA,hello!world', opts), 'I like NASA, hello! world')
  assert.equal(normalizeText('i use GitHub', { ...opts, mode: 'developer' }), 'i use GitHub')
})

test('normalization is deterministic and idempotent', () => {
  const input = 'كلمه   12،سلام!  i use https://example.com/10\nنیم‌فاصله'
  const once = normalizeText(input, opts)
  assert.equal(normalizeText(input, opts), once)
  assert.equal(normalizeText(once, opts), once)
})

test('preserves recognized unquoted code and prompted commands in developer mode', () => {
  const options = { mode: 'developer', digits: 'persian' }
  const source = 'x=1+2\nconst x = 1\n  $ npm install foo@1.2.3\nreturn x + 2;'
  assert.equal(normalizeText(source, options), source)
  assert.equal(normalizeText('Run x=1+2 here', options), 'Run x=1+2 here')
})
