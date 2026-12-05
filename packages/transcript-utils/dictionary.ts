export type DictionaryLanguage = 'fa' | 'en' | 'mixed'

export interface DictionaryEntry {
  id: string
  spoken: string
  replacement: string
  language: DictionaryLanguage
  enabled: boolean
  caseSensitive: boolean
}

export interface DictionaryStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const DICTIONARY_STORAGE_KEY = 'sttban.dictionary.v1'

function phraseKey(phrase: string): string {
  return phrase.normalize('NFC').replace(/[\u064a\u0649]/g, '\u06cc').replace(/\u0643/g, '\u06a9').replace(/\s+/gu, ' ').trim().toLowerCase()
}

/** Validate the complete payload before returning any entries. */
export function validateDictionary(value: unknown): DictionaryEntry[] {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { entries?: unknown }).entries)) throw new Error('Invalid dictionary')
  const input = (value as { entries: unknown[] }).entries
  if (input.length > 10000) throw new Error('Dictionary is too large')
  const ids = new Set<string>()
  const phrases = new Set<string>()
  return input.map((item): DictionaryEntry => {
    if (!item || typeof item !== 'object') throw new Error('Invalid dictionary entry')
    const entry = item as Record<string, unknown>
    if (typeof entry.id !== 'string' || !entry.id.trim() || entry.id.length > 128 ||
        typeof entry.spoken !== 'string' || !entry.spoken.trim() || entry.spoken.length > 512 ||
        typeof entry.replacement !== 'string' || !entry.replacement.trim() || entry.replacement.length > 4096 ||
        !['fa', 'en', 'mixed'].includes(entry.language as string) || typeof entry.enabled !== 'boolean' ||
        (entry.caseSensitive !== undefined && typeof entry.caseSensitive !== 'boolean')) throw new Error('Invalid dictionary entry')
    const key = phraseKey(entry.spoken)
    if (ids.has(entry.id) || phrases.has(key)) throw new Error('Duplicate dictionary entry')
    ids.add(entry.id)
    phrases.add(key)
    return { id: entry.id, spoken: entry.spoken.trim().normalize('NFC'), replacement: entry.replacement, language: entry.language as DictionaryLanguage, enabled: entry.enabled, caseSensitive: entry.caseSensitive === true }
  })
}

export function importDictionary(json: string): DictionaryEntry[] {
  if (json.length > 5_000_000) throw new Error('Dictionary is too large')
  return validateDictionary(JSON.parse(json))
}

export function exportDictionary(entries: DictionaryEntry[]): string {
  return JSON.stringify({ version: 1, entries: validateDictionary({ entries }) }, null, 2) + '\n'
}

export function loadDictionary(storage: DictionaryStorage): DictionaryEntry[] {
  const saved = storage.getItem(DICTIONARY_STORAGE_KEY)
  return saved === null ? [] : importDictionary(saved)
}

export function saveDictionary(storage: DictionaryStorage, entries: DictionaryEntry[]): void {
  storage.setItem(DICTIONARY_STORAGE_KEY, exportDictionary(entries))
}

const WORD = /[\p{L}\p{M}\p{N}_\u200c]/u
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Longest phrase wins at an overlapping position; replacement output is never scanned again. */
export function findDictionaryMatches(text: string, entries: readonly DictionaryEntry[]): { start: number; end: number; replacement: string; entryId: string }[] {
  const matches: { start: number; end: number; replacement: string; entryId: string; order: number }[] = []
  entries.forEach((entry, order) => {
    if (!entry.enabled || !entry.spoken.trim()) return
    const pattern = escapeRegex(entry.spoken.trim()).replace(/\s+/gu, '[^\\S\\r\\n]+')
    const expression = new RegExp(pattern, entry.caseSensitive ? 'gu' : 'giu')
    for (const match of text.matchAll(expression)) {
      const start = match.index
      const end = start + match[0].length
      const before = start ? Array.from(text.slice(Math.max(0, start - 2), start)).at(-1) : undefined
      const after = end < text.length ? String.fromCodePoint(text.codePointAt(end)!) : undefined
      if ((before && WORD.test(before)) || (after && WORD.test(after))) continue
      matches.push({ start, end, replacement: entry.replacement, entryId: entry.id, order })
    }
  })
  matches.sort((a, b) => a.start - b.start || b.end - a.end || a.order - b.order)
  let cursor = 0
  const selected: typeof matches = []
  for (const match of matches) {
    if (match.start < cursor) continue
    selected.push(match)
    cursor = match.end
  }
  return selected
}

export function applyDictionary(text: string, entries: readonly DictionaryEntry[]): string {
  let result = '', cursor = 0
  for (const match of findDictionaryMatches(text, entries)) {
    result += text.slice(cursor, match.start) + match.replacement
    cursor = match.end
  }
  return result + text.slice(cursor)
}
