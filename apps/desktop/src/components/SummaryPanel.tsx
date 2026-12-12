import { useState } from 'react'
import { Button, Dialog } from 'glisse'
import { Copy, Download, Sparkles, Square } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { analyzeText } from '../../../../packages/transcript-utils/index.ts'
import { Select } from './Select'
import { Markdown } from './Markdown'
import { copyTranscript } from './copy-transcript'
import { formatNumber, t, type Key } from '../i18n'
import { activeProvider, aiErrorKey, cancelSummary, confirmProvider, loadAiSettings, providerHost, summarize, summary, type AiProvider, type SummaryLanguage, type SummaryTemplate } from '../ai'
import { exportSelected, isDesktop, settings, view } from '../store'
import { useStoreRevision } from '../react-store'

const templates: { value: SummaryTemplate; label: Key }[] = [{ value: 'short', label: 'summary_short' }, { value: 'minutes', label: 'summary_minutes' }, { value: 'actions', label: 'summary_actions' }, { value: 'call', label: 'summary_call' }]
const languages: { value: SummaryLanguage; label: Key }[] = [{ value: 'same', label: 'summary_same' }, { value: 'fa', label: 'lang_fa' }, { value: 'en', label: 'lang_en' }]

export default function SummaryPanel({ disabled }: { disabled: boolean }) {
  useStoreRevision()
  const [template, setTemplate] = useState<SummaryTemplate>('short')
  const [language, setLanguage] = useState<SummaryLanguage>('same')
  const [asking, setAsking] = useState<AiProvider>()
  const [notice, setNotice] = useState<Key>()
  const running = !!summary.id
  const run = () => void summarize(exportSelected('txt', settings.textVersion), template, language)
  async function start() {
    setNotice(undefined)
    summary.error = ''
    try {
      await loadAiSettings()
      const provider = activeProvider()
      if (provider?.model && !provider.local && !provider.confirmed) setAsking(provider)
      else run()
    } catch (error) { summary.error = aiErrorKey(error) }
  }
  async function agree(provider: AiProvider) {
    setAsking(undefined)
    try { await confirmProvider(provider); run() } catch (error) { summary.error = aiErrorKey(error) }
  }
  async function save() {
    try { setNotice(await invoke<boolean>('save_export', { name: 'summary.md', content: summary.text + '\n' }) ? 'saved' : undefined) } catch { setNotice('save_failed') }
  }
  const needsSettings = summary.error === 'ai_error_not_configured' || summary.error === 'ai_error_bad_key' || summary.error === 'ai_error_model_missing' || summary.error === 'ai_error_invalid_url'
  return <section className="panel summary-panel" aria-labelledby="summary-title">
    <div className="panel-head"><h2 id="summary-title">{t('summary_title')}</h2></div>
    <div className="controls">
      <div className="field"><label htmlFor="summary-template">{t('summary_template')}</label><Select id="summary-template" value={template} disabled={running} items={templates.map(item => ({ value: item.value, label: t(item.label) }))} onValueChange={value => setTemplate(value as SummaryTemplate)} /></div>
      <div className="field"><label htmlFor="summary-language">{t('summary_language')}</label><Select id="summary-language" value={language} disabled={running} items={languages.map(item => ({ value: item.value, label: t(item.label) }))} onValueChange={value => setLanguage(value as SummaryLanguage)} /></div>
      {running
        ? <Button icon={<Square />} onClick={() => void cancelSummary().catch(() => {})}>{t('cancel')}</Button>
        : <Button variant="filled" icon={<Sparkles />} disabled={disabled || !isDesktop} onClick={() => void start()}>{t('summary_start')}</Button>}
    </div>
    <p className="hint pad" role="status" aria-live="polite">{running ? <>{t('summary_running')}{summary.total > 1 && <> {formatNumber(summary.step)} {t('editor_search_of')} {formatNumber(summary.total)}</>}</> : t('summary_note')}</p>
    {summary.error && <p className="message error" role="alert">{t(summary.error)} {needsSettings && <Button size="sm" onClick={() => { view.value = 'settings' }}>{t('summary_open_settings')}</Button>}</p>}
    {summary.text && <>
      <Markdown source={summary.text} dir={analyzeText(summary.text, settings.locale === 'fa' ? 'rtl' : 'ltr').direction} />
      {!running && summary.truncated && <p className="hint warn pad">{t('summary_incomplete')}</p>}
      {!running && <div className="controls"><Button size="sm" icon={<Copy />} onClick={() => void copyTranscript(() => summary.text, text => navigator.clipboard.writeText(text)).then(done => setNotice(done ? 'copied' : 'copy_failed'))}>{t('copy')}</Button>
        <Button size="sm" icon={<Download />} onClick={() => void save()}>{t('summary_save')}</Button></div>}
    </>}
    {notice && <p className="notice" role="status">{t(notice)}</p>}
    <Dialog open={!!asking} onOpenChange={open => { if (!open) setAsking(undefined) }} title={t('ai_consent_title')} description={asking && <>{t('ai_notice')} <bdi dir="ltr">{providerHost(asking)}</bdi></>}
      actions={<><Button onClick={() => setAsking(undefined)}>{t('cancel')}</Button><Button variant="filled" onClick={() => { if (asking) void agree(asking) }}>{t('ai_confirm')}</Button></>} />
  </section>
}
