import { Select } from '../components/Select'
import { Button } from 'glisse'
import { FileAudio2, FileUp } from 'lucide-react'
import { t, statusMessage, stateLabel, formatNumber, formatDecimal } from '../i18n'
import { action, active, channelSpeakers, source, fileName, currentLanguage, audio, hasTranscript, notice, isDesktop, language, status, runtime, workers, lastRun, type RunStats } from '../store'
import { useStoreRevision } from '../react-store'
import TranscriptPanel from '../components/TranscriptPanel'

function duration(seconds: number) {
  if (seconds < 60) return `${formatDecimal(seconds)} ${t('unit_seconds')}`
  const minutes = Math.floor(seconds / 60)
  return `${formatNumber(minutes)} ${t('unit_minutes')} ${formatNumber(Math.round(seconds % 60))} ${t('unit_seconds')}`
}

function RunSummary({ run }: { run: RunStats }) {
  const speed = run.audioComplete && run.seconds > 0 ? run.audioSeconds / run.seconds : 0
  return <p className="message run-summary" role="status">
    {t('run_done')}: {formatNumber(run.workers)} {t('run_workers')} · {duration(run.seconds)}
    {run.audioSeconds > 0 && <> · {t('run_audio')} {duration(run.audioSeconds)}</>}
    {speed > 0 && <> · {formatDecimal(speed)} {t('run_speed')}</>}
  </p>
}

export default function FilesView() {
  useStoreRevision()
  const s = status.value
  const message = statusMessage(s)
  const showTranscript = hasTranscript.value || audio.seconds > 0 || !!notice.value
  const workerItems = [{ value: '0', label: t('workers_auto') }, ...Array.from({ length: runtime.value?.logicalCores ?? 1 }, (_, index) => ({ value: String(index + 1), label: formatNumber(index + 1) }))]
  return <div className="view">
    <header className="desk-head">
      <h1 id="file-title">{t('nav_files')}</h1>
      <span className={`chip${s.state === 'error' ? ' bad' : ''}`}><span className="dot" />{stateLabel(s.state)}</span>
    </header>
    <section className="panel" aria-labelledby="file-title">
      {active.value && source.value === 'file' && fileName.value && s.code !== 'choose_file'
        ? <div className="file-in-progress"><div><FileUp size={17} /><strong dir="auto">{fileName.value}</strong></div><Button onClick={() => void action('stop_recording')}>{t('cancel')}</Button></div>
        : <div className="file-picker">
          <FileAudio2 size={36} strokeWidth={1.5} aria-hidden="true" />
          <h2>{t('files_title')}</h2>
          <p>{t('home_privacy_value')}</p>
          <p className="hint">{t(language.value === 'auto' ? 'workers_note_auto' : 'workers_note')}</p>
          <div className="controls center"><div className="field"><label htmlFor="file-language">{t('lang_label')}</label><Select id="file-language" value={language.value} disabled={active.value} items={[{ value: 'auto', label: t('lang_auto') }, { value: 'fa', label: t('lang_fa') }, { value: 'en', label: t('lang_en') }]} onValueChange={value => { language.value = value }} /></div>
            <div className="field"><label htmlFor="file-workers">{t('workers_label')}</label><Select id="file-workers" value={String(workers.value)} disabled={active.value} items={workerItems} onValueChange={value => { workers.value = Number(value) }} /></div>
            <Button variant="filled" disabled={active.value || !isDesktop} icon={<FileUp />} onClick={() => void action('transcribe_file')}>{t('files_choose')}</Button></div>
          <label className="toggle"><input type="checkbox" checked={channelSpeakers.value} disabled={active.value} onChange={event => { channelSpeakers.value = event.target.checked }} /> {t('files_channels')}</label>
          <p className="hint">{t('files_channels_note')}</p>
        </div>}
      {message && <p className={`message${s.state === 'error' ? ' error' : ''}`} role="status">
        {message}
        {source.value === 'file' && /\.wma$/i.test(fileName.value) && s.state === 'error' && <> {t('files_wma_error')}</>}
      </p>}
      {!active.value && source.value === 'file' && lastRun.value && <RunSummary run={lastRun.value} />}
      {currentLanguage.value && <div className="panel-foot"><span>{t('engine_language')} <strong className="mono" dir="ltr">{currentLanguage.value}</strong></span></div>}
    </section>
    {showTranscript && <>
      <TranscriptPanel emptyText={t('empty_file')} />
      <p className="privacy-note">{t('privacy_note')}</p>
    </>}
  </div>
}
