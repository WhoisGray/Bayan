import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, Input, SearchField } from 'glisse'
import { Pencil, Trash2 } from 'lucide-react'
import { analyzeText } from '../../../../packages/transcript-utils/index.ts'
import { clock } from '../format'
import { deleteSession, history, historyErrorKey, listHistory, openSession, PAGE, renameSession, type HistoryEntry } from '../history'
import { formatDate, t, type Key } from '../i18n'
import { isDesktop, nativeConfirm, settings, view } from '../store'
import { useStoreRevision } from '../react-store'

const sourceName = (entry: HistoryEntry) => t(entry.source === 'meeting' ? 'history_meeting' : entry.source === 'system' ? 'history_system' : entry.source === 'live' ? 'history_live' : 'history_file')

export default function HistoryView() {
  useStoreRevision()
  const [query, setQuery] = useState('')
  const [entries, setEntries] = useState<HistoryEntry[]>()
  const [more, setMore] = useState(false)
  const [error, setError] = useState<Key>()
  const [renaming, setRenaming] = useState<{ id: string; title: string }>()
  const [deleting, setDeleting] = useState<HistoryEntry>()
  const request = useRef(0)

  async function load(text: string, previous: HistoryEntry[]) {
    const current = ++request.current
    try {
      const page = await listHistory(text, previous.length)
      // A slow answer to an earlier search must not replace a newer one.
      if (current !== request.current) return
      setEntries([...previous, ...page]); setMore(page.length === PAGE); setError(undefined)
    } catch (reason) { if (current === request.current) setError(historyErrorKey(reason)) }
  }
  useEffect(() => {
    if (!isDesktop) return
    const timer = setTimeout(() => void load(query, []), query ? 250 : 0)
    return () => clearTimeout(timer)
  }, [query])
  async function attempt(work: () => Promise<void>) {
    setError(undefined)
    try { await work() } catch (reason) { setError(historyErrorKey(reason)) }
  }
  const rename = () => attempt(async () => {
    const title = renaming?.title.trim()
    if (!renaming || !title) return
    await renameSession(renaming.id, title)
    setEntries(list => list?.map(entry => entry.id === renaming.id ? { ...entry, title } : entry))
    setRenaming(undefined)
  })
  const remove = (entry: HistoryEntry) => attempt(async () => {
    setDeleting(undefined)
    await deleteSession(entry.id)
    setEntries(list => list?.filter(item => item.id !== entry.id))
  })

  return <div className="view">
    <header className="view-head"><h1>{t('history_title')}</h1><p>{isDesktop ? t('history_intro') : t('desktop_only')}</p></header>
    {isDesktop && !history.enabled && <p className="message">{t('history_off')} <Button size="sm" onClick={() => { view.value = 'settings' }}>{t('history_open_settings')}</Button></p>}
    {error && <p className="message error" role="alert">{t(error)}</p>}
    {isDesktop && <section className="panel" aria-label={t('history_title')}>
      {(!!entries?.length || query) && <div className="history-search"><SearchField dir="auto" aria-label={t('history_search')} placeholder={t('history_search')} maxLength={200} value={query} onValueChange={setQuery} /></div>}
      {entries && !entries.length && <div className="empty" role="status">{query ? <p>{t('history_none')}</p> : <><h3>{t('history_empty')}</h3>{history.enabled && <p>{t('history_empty_on')}</p>}</>}</div>}
      {!!entries?.length && <ul className="history-list">{entries.map(entry => {
        const name = entry.title || sourceName(entry)
        const profile = analyzeText(entry.excerpt, settings.locale === 'fa' ? 'rtl' : 'ltr')
        return <li key={entry.id} className="history-item">
          {renaming?.id === entry.id
            ? <form className="actions" onSubmit={event => { event.preventDefault(); void rename() }}>
              <Input autoFocus dir="auto" aria-label={t('history_name')} maxLength={200} value={renaming.title} onValueChange={title => setRenaming({ id: entry.id, title })} onKeyDown={event => { if (event.key === 'Escape') setRenaming(undefined) }} />
              <Button size="sm" variant="filled" type="submit" disabled={!renaming.title.trim()}>{t('history_save_name')}</Button>
              <Button size="sm" onClick={() => setRenaming(undefined)}>{t('cancel')}</Button>
            </form>
            : <div className="actions">
              <button type="button" className="history-name" title={t('history_open')} onClick={() => void attempt(() => openSession(entry.id, () => nativeConfirm(t('history_open'), t('history_replace'))))}><bdi>{name}</bdi></button>
              <span className="actions">
                <Button size="sm" icon={<Pencil />} aria-label={`${t('history_rename')}: ${name}`} onClick={() => setRenaming({ id: entry.id, title: name })}>{t('history_rename')}</Button>
                <Button size="sm" icon={<Trash2 />} destructive aria-label={`${t('history_delete')}: ${name}`} onClick={() => setDeleting(entry)}>{t('history_delete')}</Button>
              </span>
            </div>}
          <div className="history-meta">
            <span>{entry.createdAtMs === null ? t('history_date_unknown') : formatDate(entry.createdAtMs)}</span>
            {entry.durationMs !== null && <span className="mono" dir="ltr">{clock(entry.durationMs)}</span>}
            {entry.title && entry.source && <span>{sourceName(entry)}</span>}
            {(entry.language === 'fa' || entry.language === 'en') && <span>{t(`lang_${entry.language}`)}</span>}
            {entry.edited && <span className="chip">{t('history_edited')}</span>}
            {entry.summarized && <span className="chip">{t('history_summarized')}</span>}
          </div>
          <p className="history-excerpt" dir={profile.direction} lang={profile.persian ? 'fa' : 'en'}>{entry.excerpt}</p>
        </li>
      })}</ul>}
      {more && <div className="controls center"><Button onClick={() => void load(query, entries ?? [])}>{t('history_more')}</Button></div>}
    </section>}
    <Dialog open={!!deleting} onOpenChange={open => { if (!open) setDeleting(undefined) }} title={t('history_delete_title')}
      description={deleting && <><bdi>{deleting.title || sourceName(deleting)}</bdi><br />{t('history_delete_note')}</>}
      actions={<><Button onClick={() => setDeleting(undefined)}>{t('cancel')}</Button><Button destructive onClick={() => { if (deleting) void remove(deleting) }}>{t('history_delete')}</Button></>} />
  </div>
}
