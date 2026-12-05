import { Select } from './Select'
import { useRef, useState } from 'react'
import { Button, Dialog, Input, Modal, SearchField, Switch } from 'glisse'
import type { DictionaryState } from '../../../../packages/transcript-utils/dictionary-recovery.ts'

export type SmartTextEntry = {
  id: string
  spoken: string
  replacement: string
  language: 'fa' | 'en' | 'mixed'
  enabled: boolean
  caseSensitive?: boolean
}
export type SmartTextOptions = {
  mode: 'general' | 'chat' | 'formal' | 'developer'
  digits: 'preserve' | 'persian' | 'english'
  normalizationEnabled: boolean
  dictionaryEnabled: boolean
}
export type SmartTextSettingsProps = {
  locale: 'fa' | 'en'
  options: SmartTextOptions
  entries: SmartTextEntry[]
  onOptionsChange: (options: SmartTextOptions) => void
  /** These callbacks validate and persist before resolving. Reject on failure. */
  onSave: (entry: SmartTextEntry) => void | Promise<void>
  onDelete: (id: string) => void | Promise<void>
  onImport: (json: string) => void | Promise<void>
  onExport: () => void | Promise<void>
  recovery: DictionaryState
  onRetry: () => void | Promise<void>
  onRecover: (mode: 'import' | 'backup' | 'reset', json?: string) => void | Promise<void>
  onExportDamaged: () => void | Promise<void>
}

const messages = {
  en: {
    title: 'Smart Text', normalizationEnabled: 'Enable normalization', dictionaryEnabled: 'Enable dictionary', mode: 'Writing mode', digits: 'Digits', general: 'General', chat: 'Chat', formal: 'Formal', developer: 'Developer', preserve: 'Keep original', persian: 'Persian', english: 'English',
    dictionary: 'Personal dictionary', search: 'Search dictionary', add: 'Add entry', edit: 'Edit', remove: 'Delete', enabled: 'Enabled', spoken: 'Spoken phrase', replacement: 'Replacement', language: 'Language', mixed: 'Mixed', caseSensitive: 'Match letter case', save: 'Save', cancel: 'Cancel', import: 'Import JSON', export: 'Export JSON', empty: 'No matching entries.', deleteTitle: 'Delete dictionary entry?', deleteDescription: 'This removes the entry from your dictionary.', importTitle: 'Import dictionary?', importDescription: 'The imported dictionary will replace the current dictionary.', invalid: 'Could not save or import. Check for invalid or duplicate entries and available storage.', required: 'Both phrases are required.', tooLarge: 'The file is too large.', newEntry: 'New dictionary entry', editEntry: 'Edit dictionary entry', recoveryTitle: 'Dictionary needs recovery', recoveryNote: 'The saved dictionary could not be read. It has not been replaced. Export the damaged data or restore a valid backup. Storage errors may prevent recovery.', retry: 'Retry', backup: 'Restore previous version', damaged: 'Export damaged data', reset: 'Reset dictionary', resetTitle: 'Reset the dictionary?', resetNote: 'This replaces the unreadable dictionary with an empty one. Its damaged data is archived locally first.', recoveryImport: 'Import backup', recoveryImportNote: 'The saved damaged data will be archived locally before the backup is applied.', recoveryError: 'Recovery failed. The saved dictionary has not been replaced; check the backup and available storage.',
  },
  fa: {
    title: 'متن هوشمند', normalizationEnabled: 'فعال‌سازی یکسان‌سازی', dictionaryEnabled: 'فعال‌سازی واژه‌نامه', mode: 'حالت نوشتار', digits: 'اعداد', general: 'عمومی', chat: 'گفتگو', formal: 'رسمی', developer: 'برنامه‌نویسی', preserve: 'بدون تغییر', persian: 'فارسی', english: 'انگلیسی',
    dictionary: 'واژه‌نامه شخصی', search: 'جستجوی واژه‌نامه', add: 'افزودن واژه', edit: 'ویرایش', remove: 'حذف', enabled: 'فعال', spoken: 'عبارت گفتاری', replacement: 'جایگزین', language: 'زبان', mixed: 'ترکیبی', caseSensitive: 'حساس به بزرگی حروف', save: 'ذخیره', cancel: 'انصراف', import: 'درون‌ریزی JSON', export: 'برون‌بری JSON', empty: 'موردی پیدا نشد.', deleteTitle: 'این واژه حذف شود؟', deleteDescription: 'این مورد از واژه‌نامه شما حذف می‌شود.', importTitle: 'واژه‌نامه درون‌ریزی شود؟', importDescription: 'واژه‌نامه فعلی با واژه‌نامه واردشده جایگزین می‌شود.', invalid: 'ذخیره یا درون‌ریزی انجام نشد. ورودی تکراری یا نامعتبر و فضای ذخیره را بررسی کنید.', required: 'هر دو عبارت لازم هستند.', tooLarge: 'حجم فایل بیش از حد مجاز است.', newEntry: 'واژه جدید', editEntry: 'ویرایش واژه', recoveryTitle: 'واژه‌نامه به بازیابی نیاز دارد', recoveryNote: 'خواندن واژه‌نامه ذخیره‌شده ممکن نشد و جایگزین نشده است. داده آسیب‌دیده را برون‌بری یا نسخه سالم را بازیابی کنید. خطای فضای ذخیره ممکن است مانع بازیابی شود.', retry: 'تلاش دوباره', backup: 'بازیابی نسخه قبلی', damaged: 'برون‌بری داده آسیب‌دیده', reset: 'بازنشانی واژه‌نامه', resetTitle: 'واژه‌نامه بازنشانی شود؟', resetNote: 'واژه‌نامه خوانده‌نشده با واژه‌نامه خالی جایگزین می‌شود. ابتدا داده آسیب‌دیده به‌صورت محلی بایگانی می‌شود.', recoveryImport: 'درون‌ریزی نسخه پشتیبان', recoveryImportNote: 'پیش از اعمال نسخه پشتیبان، داده آسیب‌دیده به‌صورت محلی بایگانی می‌شود.', recoveryError: 'بازیابی انجام نشد و واژه‌نامه ذخیره‌شده جایگزین نشده است. نسخه پشتیبان و فضای ذخیره را بررسی کنید.',
  },
} as const

export default function SmartTextSettings({ locale, options, entries, onOptionsChange, onSave, onDelete, onImport, onExport, recovery, onRetry, onRecover, onExportDamaged }: SmartTextSettingsProps) {
  const m = messages[locale]
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState<SmartTextEntry | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [importText, setImportText] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [resetOpen, setResetOpen] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const filtered = entries.filter(entry => `${entry.spoken} ${entry.replacement}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const changeDraft = (update: Partial<SmartTextEntry>) => setDraft(current => current ? { ...current, ...update } : null)
  const attempt = async (action: () => void | Promise<void>, success?: () => void) => {
    setError('')
    try { await action(); success?.() } catch { setError(recovery.kind === 'unreadable' ? m.recoveryError : m.invalid) }
  }
  const newEntry = () => {
    setError('')
    setDraft({ id: crypto.randomUUID(), spoken: '', replacement: '', language: 'mixed', enabled: true, caseSensitive: false })
  }
  const save = () => {
    if (!draft) return
    if (!draft.spoken.trim() || !draft.replacement.trim()) { setError(m.required); return }
    void attempt(() => onSave({ ...draft, spoken: draft.spoken.trim(), replacement: draft.replacement.trim() }), () => setDraft(null))
  }

  return <section className="panel pad stack" dir={locale === 'fa' ? 'rtl' : 'ltr'}>
    <h2>{m.title}</h2>
    <div className="setting"><span>{m.normalizationEnabled}</span><Switch className="smart-switch" dir="ltr" aria-label={m.normalizationEnabled} checked={options.normalizationEnabled} onCheckedChange={normalizationEnabled => onOptionsChange({ ...options, normalizationEnabled })} /></div>
    <div className="setting"><span>{m.dictionaryEnabled}</span><Switch className="smart-switch" dir="ltr" aria-label={m.dictionaryEnabled} checked={options.dictionaryEnabled} onCheckedChange={dictionaryEnabled => onOptionsChange({ ...options, dictionaryEnabled })} /></div>
    <div className="setting setting-field"><label htmlFor="smart-mode">{m.mode}</label><Select id="smart-mode" aria-label={m.mode} value={options.mode} items={(['general', 'chat', 'formal', 'developer'] as const).map(value => ({ value, label: m[value] }))} onValueChange={value => onOptionsChange({ ...options, mode: value as SmartTextOptions['mode'] })} /></div>
    <div className="setting setting-field"><label htmlFor="smart-digits">{m.digits}</label><Select id="smart-digits" aria-label={m.digits} value={options.digits} items={(['preserve', 'persian', 'english'] as const).map(value => ({ value, label: m[value] }))} onValueChange={value => onOptionsChange({ ...options, digits: value as SmartTextOptions['digits'] })} /></div>
    <h2 className="dictionary-title">{m.dictionary}</h2>
    {recovery.kind === 'unreadable' ? <div role="alert" className="stack">
      <h3>{m.recoveryTitle}</h3><p>{m.recoveryNote}</p>
      <div className="actions"><Button onClick={() => void attempt(onRetry)}>{m.retry}</Button><Button onClick={() => fileInput.current?.click()}>{m.recoveryImport}</Button><Button disabled={!recovery.backupAvailable} onClick={() => void attempt(() => onRecover('backup'))}>{m.backup}</Button><Button disabled={recovery.raw === null} onClick={() => void attempt(onExportDamaged)}>{m.damaged}</Button><Button destructive onClick={() => setResetOpen(true)}>{m.reset}</Button></div>
      {error && <p className="message error">{error}</p>}
    </div> : <>
    <div className="dictionary-tools"><SearchField aria-label={m.search} placeholder={m.search} value={search} onValueChange={setSearch} />
    <div className="actions"><Button onClick={newEntry}>{m.add}</Button><Button onClick={() => fileInput.current?.click()}>{m.import}</Button><Button onClick={() => void attempt(onExport)}>{m.export}</Button></div></div>
    {error && <p className="message error" role="alert">{error}</p>}
    {filtered.length === 0 ? <p>{m.empty}</p> : <ul className="stack dictionary-list">{filtered.map(entry => <li key={entry.id} className="setting">
      <div><bdi>{entry.spoken}</bdi> {locale === 'fa' ? '←' : '→'} <bdi>{entry.replacement}</bdi></div>
      <div className="actions"><Switch className="smart-switch" dir="ltr" aria-label={`${m.enabled}: ${entry.spoken}`} checked={entry.enabled} onCheckedChange={enabled => void attempt(() => onSave({ ...entry, enabled }))} /><Button onClick={() => { setError(''); setDraft({ ...entry }) }}>{m.edit}</Button><Button destructive onClick={() => { setError(''); setDeleteId(entry.id) }}>{m.remove}</Button></div>
    </li>)}</ul>}</>}
    <input ref={fileInput} hidden type="file" accept="application/json,.json" onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (!file) return
      if (file.size > 5 * 1024 * 1024) { setError(m.tooLarge); return }
      void file.text().then(text => { setError(''); setImportText(text) }).catch(() => setError(m.invalid))
    }} />
    <Modal open={draft !== null} onOpenChange={open => { if (!open) setDraft(null) }} title={draft && entries.some(entry => entry.id === draft.id) ? m.editEntry : m.newEntry}>
      <Modal.Header><Modal.Title>{draft && entries.some(entry => entry.id === draft.id) ? m.editEntry : m.newEntry}</Modal.Title><Modal.Close /></Modal.Header>
      <Modal.Body>{draft && <div className="stack dictionary-form">
        <label>{m.spoken}<Input aria-label={m.spoken} value={draft.spoken} onValueChange={spoken => changeDraft({ spoken })} dir="auto" /></label>
        <label>{m.replacement}<Input aria-label={m.replacement} value={draft.replacement} onValueChange={replacement => changeDraft({ replacement })} dir="auto" /></label>
        <div className="field"><label htmlFor="entry-language">{m.language}</label><Select id="entry-language" aria-label={m.language} value={draft.language} items={[{ value: 'fa', label: m.persian }, { value: 'en', label: m.english }, { value: 'mixed', label: m.mixed }]} onValueChange={language => changeDraft({ language: language as SmartTextEntry['language'] })} /></div>
        <label>{m.caseSensitive} <Switch className="smart-switch" dir="ltr" aria-label={m.caseSensitive} checked={!!draft.caseSensitive} onCheckedChange={caseSensitive => changeDraft({ caseSensitive })} /></label>
        {error && <p className="message error" role="alert">{error}</p>}
      </div>}</Modal.Body>
      <Modal.Footer><Button onClick={() => setDraft(null)}>{m.cancel}</Button><Button variant="filled" onClick={save}>{m.save}</Button></Modal.Footer>
    </Modal>
    <Dialog open={deleteId !== null} onOpenChange={open => { if (!open) setDeleteId(null) }} title={m.deleteTitle} description={error || m.deleteDescription} actions={<><Button onClick={() => setDeleteId(null)}>{m.cancel}</Button><Button destructive onClick={() => { if (deleteId) void attempt(() => onDelete(deleteId), () => setDeleteId(null)) }}>{m.remove}</Button></>} />
    <Dialog open={importText !== null} onOpenChange={open => { if (!open) setImportText(null) }} title={m.importTitle} description={error || (recovery.kind === 'unreadable' ? m.recoveryImportNote : m.importDescription)} actions={<><Button onClick={() => setImportText(null)}>{m.cancel}</Button><Button onClick={() => { if (importText !== null) void attempt(() => recovery.kind === 'unreadable' ? onRecover('import', importText) : onImport(importText), () => setImportText(null)) }}>{m.import}</Button></>} />
    <Dialog open={resetOpen} onOpenChange={setResetOpen} title={m.resetTitle} description={error || m.resetNote} actions={<><Button onClick={() => setResetOpen(false)}>{m.cancel}</Button><Button destructive onClick={() => void attempt(() => onRecover('reset'), () => setResetOpen(false))}>{m.reset}</Button></>} />
  </section>
}
