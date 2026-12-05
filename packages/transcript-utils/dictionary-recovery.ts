import { DICTIONARY_STORAGE_KEY, exportDictionary, importDictionary, type DictionaryEntry, type DictionaryStorage } from './dictionary.ts'

export const DICTIONARY_BACKUP_KEY = 'sttban.dictionary.backup.v1'
export const DICTIONARY_DAMAGED_KEY = 'sttban.dictionary.damaged.v1'
export type DictionaryState =
  | { kind: 'ready'; entries: DictionaryEntry[] }
  | { kind: 'unreadable'; raw: string | null; backupAvailable: boolean }

function validBackup(storage: DictionaryStorage): string | null {
  try { const backup = storage.getItem(DICTIONARY_BACKUP_KEY); if (backup !== null) importDictionary(backup); return backup } catch { return null }
}

export function inspectDictionary(storage: DictionaryStorage): DictionaryState {
  let raw: string | null = null
  try {
    raw = storage.getItem(DICTIONARY_STORAGE_KEY)
    return { kind: 'ready', entries: raw === null ? [] : importDictionary(raw) }
  } catch {
    return { kind: 'unreadable', raw, backupAvailable: validBackup(storage) !== null }
  }
}

/** Save a validated previous version before replacing a readable dictionary. */
export function writeDictionary(storage: DictionaryStorage, entries: DictionaryEntry[]): DictionaryEntry[] {
  const next = exportDictionary(entries)
  const current = storage.getItem(DICTIONARY_STORAGE_KEY)
  if (current !== null) { importDictionary(current); storage.setItem(DICTIONARY_BACKUP_KEY, current) }
  storage.setItem(DICTIONARY_STORAGE_KEY, next)
  return importDictionary(next)
}

/** Preserve damaged bytes before any explicit replacement; never replace a preexisting archive. */
export function recoverDictionary(storage: DictionaryStorage, state: DictionaryState, mode: 'import' | 'backup' | 'reset', json?: string): DictionaryEntry[] {
  if (state.kind !== 'unreadable') throw new Error('Dictionary is not in recovery')
  const replacement = mode === 'import' ? json : mode === 'backup' ? validBackup(storage) : exportDictionary([])
  if (replacement == null) throw new Error('Recovery data is unavailable')
  const entries = importDictionary(replacement)
  const current = storage.getItem(DICTIONARY_STORAGE_KEY)
  if (current !== state.raw) throw new Error('Saved dictionary changed; retry first')
  if (current !== null) {
    let key = DICTIONARY_DAMAGED_KEY, suffix = 0
    while (storage.getItem(key) !== null) key = `${DICTIONARY_DAMAGED_KEY}.${++suffix}`
    storage.setItem(key, current)
  }
  storage.setItem(DICTIONARY_STORAGE_KEY, exportDictionary(entries))
  return entries
}
