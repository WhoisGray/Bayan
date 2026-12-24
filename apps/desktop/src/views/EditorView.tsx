import { Select } from '../components/Select'
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from 'glisse'
import { Check, ChevronDown, ChevronUp, Copy, Redo2, Undo2 } from 'lucide-react'
import { analyzeText, type TextVersion } from '../../../../packages/transcript-utils/index.ts'
import type { DisplayProjection, DisplaySegment, DisplayUnit } from '../../../../packages/transcript-utils/projection.ts'
import { t, formatNumber } from '../i18n'
import { audio, canRedoEdit, canUndoEdit, clearDisplayEdits, edits, exportSelected, hasTranscript, isPlayingAt, notice, projectionFor, redoDisplayEdit, seek, setDisplayEdit, settings, transcript, undoDisplayEdit, view } from '../store'
import { useStoreRevision, useStoreSelector } from '../react-store'
import { clock } from '../format'
import DetectSpeakers from '../components/DetectSpeakers'
import ExportControl from '../components/ExportControl'
import HistoryStatus from '../components/HistoryStatus'
import SpeakerChip from '../components/SpeakerChip'
import SummaryPanel from '../components/SummaryPanel'
import AudioPlayer from '../components/AudioPlayer'
import { wordBoundaryKey } from '../playback-position'
import { createProjectionSearch } from '../projection-search'
import { isEditorSearchShortcut } from '../editor-shortcut'
import { copyTranscript } from '../components/copy-transcript'

const versions: { id: TextVersion; label: 'version_original' | 'version_normalized' | 'version_edited' }[] = [
  { id: 'original', label: 'version_original' }, { id: 'normalized', label: 'version_normalized' }, { id: 'edited', label: 'version_edited' },
]

const EditorSegment = memo(function EditorSegment({ segment, index, selected, register }: { segment: DisplaySegment; index: number; selected: boolean; register: (id: string, element: HTMLElement | null) => void }) {
  useStoreSelector(() => {
    const current = isPlayingAt(segment.startMs, segment.endMs)
    const word = wordBoundaryKey(segment.units, audio.time * 1000)
    return `${settings.locale}:${settings.textVersion}:${!!audio.seconds}:${current}:${word}:${audio.playing}`
  })
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const editingRef = useRef<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const article = useRef<HTMLElement>(null)
  const current = isPlayingAt(segment.startMs, segment.endMs)
  const previous = useRef(current)
  useEffect(() => {
    if (current && !previous.current && audio.playing) article.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    previous.current = current
  }, [current])
  useEffect(() => { if (editing) { input.current?.focus(); input.current?.select() } }, [editing])
  function begin(id: string, text: string) { editingRef.current = id; setEditing(id); setDraft(text) }
  function cancel() { editingRef.current = null; setEditing(null) }
  function commit(unit: DisplayUnit) {
    if (editingRef.current !== unit.id) return
    const text = draft.trim()
    if (text && text !== unit.text) {
      setDisplayEdit(unit, text)
      settings.textVersion = 'edited'
    }
    cancel()
  }
  const profile = analyzeText(segment.units.map(unit => unit.text).join(' '), settings.locale === 'fa' ? 'rtl' : 'ltr')
  return <article ref={element => { article.current = element; register(segment.id, element) }} tabIndex={-1} className={`seg${current ? ' current' : ''}${selected ? ' search-current' : ''} ${profile.persian ? 'fa' : 'en'}`}>
    <header className="seg-meta"><span className="seg-index">{index + 1}</span><span className="mono" dir="ltr">{clock(segment.startMs)} – {clock(segment.endMs)}</span><SpeakerChip segmentId={segment.id} speakerId={segment.speakerId} /></header>
    <p className="seg-text words" dir={profile.direction} lang={profile.persian ? 'fa' : 'en'}>
      {segment.units.map((unit, i) => <Fragment key={unit.id}>
        {i > 0 && !unit.join && ' '}
        {editing === unit.id
          ? <input ref={input} value={draft} onChange={event => setDraft(event.target.value)} className="word-input" style={{ width: Math.max(4, draft.length + 2) + 'ch' }} aria-label={unit.text} title={t('editor_edit_hint')} onKeyDown={event => { if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return; if (event.key === 'Enter') { event.preventDefault(); commit(unit) } else if (event.key === 'Escape') { event.preventDefault(); cancel() } }} onBlur={() => commit(unit)} />
          : <button type="button" className={`word${unit.edited ? ' edited' : ''}${isPlayingAt(unit.startMs, unit.endMs) ? ' now' : ''}`} title={unit.edited ? t('editor_needs_review') : audio.seconds ? t('editor_word_hint') : undefined} onClick={() => audio.seconds ? seek(unit.startMs / 1000, true) : begin(unit.id, unit.text)} onDoubleClick={() => begin(unit.id, unit.text)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); begin(unit.id, unit.text) } }}><bdi>{unit.text}</bdi>{unit.edited && <Check size={11} className="mark" />}</button>}
      </Fragment>)}
    </p>
  </article>
})

const EditorRows = memo(function EditorRows({ projection, selectedId, register, fontSize }: {
  projection: DisplayProjection; selectedId: string | undefined
  register: (id: string, element: HTMLElement | null) => void; fontSize: number
}) {
  return <div className="segments editor" style={{ fontSize: fontSize + 'px' }}>
    {projection.segments.map((segment, index) => <EditorSegment key={segment.id} segment={segment} index={index} selected={selectedId === segment.id} register={register} />)}
  </div>
})

export default function EditorView() {
  useStoreRevision()
  const document = transcript.value
  const projection = projectionFor(settings.textVersion)
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const searchInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!searchInput.current || !isEditorSearchShortcut(event)) return
      event.preventDefault()
      searchInput.current.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  const segmentElements = useRef(new Map<string, HTMLElement>())
  const register = useCallback((id: string, element: HTMLElement | null) => { if (element) segmentElements.current.set(id, element); else segmentElements.current.delete(id) }, [])
  const search = useMemo(() => createProjectionSearch(projection), [projection])
  const results = useMemo(() => search(query), [search, query])
  const resultIndex = results.length ? Math.min(selectedIndex, results.length - 1) : -1
  const selected = results[resultIndex]
  function navigate(direction: number, focusResult = true) {
    if (!results.length) return
    const next = resultIndex < 0 ? (direction > 0 ? 0 : results.length - 1) : (resultIndex + direction + results.length) % results.length
    setSelectedIndex(next)
    const element = segmentElements.current.get(results[next].id)
    element?.scrollIntoView({ block: 'nearest' })
    if (focusResult) element?.focus({ preventScroll: true })
  }
  const editedCount = Object.keys(edits.value).length
  const wordCount = useMemo(() => document.segments.reduce((sum, segment) => sum + segment.words.length, 0), [document])
  const exportError = useMemo(() => {
    try { exportSelected('txt', settings.textVersion); return '' } catch (error) { return String(error) }
  }, [projection, settings.textVersion])
  async function copyText() {
    const copied = await copyTranscript(
      () => exportSelected('txt', settings.textVersion).replace(/\n$/, ''),
      text => navigator.clipboard.writeText(text),
    )
    notice.value = t(copied ? 'copied' : 'copy_failed')
  }
  return <div className="view">
    <header className="view-head"><h1>{t('editor_title')}</h1>{hasTranscript.value && <p>{t('editor_intro')}</p>}</header>
    {!hasTranscript.value ? <section className="panel"><div className="empty"><h3>{t('empty_title')}</h3><p>{t('editor_empty')}</p><div className="controls center"><Button variant="filled" onClick={() => { view.value = 'live' }}>{t('nav_live')}</Button><Button onClick={() => { view.value = 'files' }}>{t('nav_files')}</Button></div></div></section>
      : <section className="panel" aria-labelledby="editor-title">
        <div className="panel-head editor-toolbar"><h2 id="editor-title">{t('transcript')}</h2>
          <span className="hint">{t('stat_segments')}: {formatNumber(document.segments.length)} · {t('stat_words')}: {formatNumber(wordCount)} · {t('editor_edited')}: {formatNumber(editedCount)}</span>
          <div className="actions edit-history"><Button size="sm" icon={<Undo2 />} disabled={!canUndoEdit.value} onClick={() => { undoDisplayEdit(); settings.textVersion = 'edited' }}>{settings.locale === 'fa' ? 'واگرد' : 'Undo'}</Button>
          <Button size="sm" icon={<Redo2 />} disabled={!canRedoEdit.value} onClick={() => { redoDisplayEdit(); settings.textVersion = 'edited' }}>{settings.locale === 'fa' ? 'بازانجام' : 'Redo'}</Button>
          <Button size="sm" disabled={!editedCount} onClick={() => { clearDisplayEdits(); notice.value = '' }}>{t('editor_reset')}</Button></div>
          <div className="actions">
          <div className="inline-field"><label htmlFor="editor-version">{t('editor_version')}</label><Select id="editor-version" size="sm" value={settings.textVersion} items={versions.map(v => ({ value: v.id, label: t(v.label) }))} onValueChange={value => { setSelectedIndex(-1); settings.textVersion = value as TextVersion }} /></div>
          <Button size="sm" icon={<Copy />} onClick={() => void copyText()}>{t('copy')}</Button><ExportControl disabled={!!exportError} />
        </div></div>
        <div className="editor-search">
          <input ref={searchInput} id="editor-search" aria-label={t('editor_search')} placeholder={t('editor_search')} aria-describedby="editor-search-shortcut editor-search-status" type="search" dir="auto" value={query} onChange={event => { setQuery(event.target.value); setSelectedIndex(-1) }} onKeyDown={event => { if (event.key === 'Enter' && !event.defaultPrevented && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); navigate(event.shiftKey ? -1 : 1, false) } }} />
          <Button icon={<ChevronUp />} aria-label={t('editor_search_previous')} title={t('editor_search_previous')} disabled={!results.length} onClick={() => navigate(-1)} />
          <Button icon={<ChevronDown />} aria-label={t('editor_search_next')} title={t('editor_search_next')} disabled={!results.length} onClick={() => navigate(1)} />
          <details className="editor-help"><summary>{settings.locale === 'fa' ? 'راهنمای ویرایش و میانبرها' : 'Editing and keyboard shortcuts'}</summary>
            <p>{settings.locale === 'fa' ? 'واگرد و بازانجام فقط با دکمه‌ها و برای ویرایش‌های همین نشست در دسترس‌اند؛ میانبرهای صفحه‌کلید در فیلدهای متنی رفتار معمول خود را دارند.' : 'Undo and redo use these buttons for edits in this session only; keyboard shortcuts in text fields keep their usual behavior.'}</p>
            <span id="editor-search-shortcut" className="hint">{settings.locale === 'fa' ? 'میانبر جستجو: ⌘F در مک یا Ctrl+F در ویندوز و لینوکس (بیرون از فیلدهای متنی). نتیجهٔ بعدی: Enter؛ نتیجهٔ قبلی: Shift+Enter' : 'Focus search: ⌘F on Mac or Ctrl+F on Windows and Linux (outside text fields). Next result: Enter; previous result: Shift+Enter'}</span>
          </details>
          <span id="editor-search-status" role="status" aria-live="polite">{query.trim() && (results.length ? selected ? `${formatNumber(resultIndex + 1)} ${t('editor_search_of')} ${formatNumber(results.length)} ${t('editor_search_results')} · ${clock(selected.startMs)} – ${clock(selected.endMs)}` : `${formatNumber(results.length)} ${t('editor_search_results')}` : t('editor_search_none'))}</span>
        </div>
        {notice.value && <p className="notice" role="status">{notice.value}</p>}
        <HistoryStatus />
        {audio.seconds > 0 && <div className="player-bar"><AudioPlayer /></div>}
        <DetectSpeakers />
        {settings.textVersion === 'normalized' && <p className="hint pad">{t('normalized_note')}</p>}
        {editedCount > 0 && <p className="hint pad">{settings.locale === 'fa' ? 'ویرایش‌های شما حفظ می‌شوند؛ تغییر تنظیمات متن هوشمند ممکن است متن عادی‌سازی‌شده را تغییر دهد.' : 'Your edits are preserved; changing Smart Text settings may change the normalized text.'}</p>}
        {exportError && <p className="message error" role="alert">{t('editor_export_error')} {exportError}</p>}
        <EditorRows projection={projection} selectedId={selected?.id} register={register} fontSize={settings.fontSize} />
      </section>}
    {hasTranscript.value && <SummaryPanel disabled={!!exportError} />}
  </div>
}
