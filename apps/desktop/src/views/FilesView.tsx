import { Button, Select } from 'glisse'
import { FileUp } from 'lucide-react'
import { t, statusMessage, stateLabel } from '../i18n'
import { action, active, source, fileName, currentLanguage, ffmpeg, isDesktop, language, status } from '../store'
import { useStoreRevision } from '../react-store'
import TranscriptPanel from '../components/TranscriptPanel'

export default function FilesView() {
  useStoreRevision()
  const s = status.value
  return <div className="view">
    <header className="view-head"><h1>{t('nav_files')}</h1><p>{t('files_intro')}</p></header>
    <section className="panel" aria-labelledby="file-title">
      <div className="panel-head"><h2 id="file-title">{t('files_title')}</h2><span className={`chip${s.state === 'error' ? ' bad' : ''}`}><span className="dot" />{stateLabel(s.state)}</span></div>
      {active.value && source.value === 'file' && fileName.value && s.code !== 'choose_file'
        ? <div className="file-in-progress"><div><FileUp size={17} /><strong dir="auto">{fileName.value}</strong></div><Button onClick={() => void action('stop_recording')}>{t('cancel')}</Button></div>
        : <div className="dropzone">
          <div className="empty-icon"><FileUp size={26} strokeWidth={1.5} /></div><h3>{t('files_drop_title')}</h3><p>{t('files_drop_note')}</p>
          <div className="controls center"><div className="field"><label htmlFor="file-language">{t('lang_label')}</label><Select id="file-language" value={language.value} disabled={active.value} items={[{ value: 'auto', label: t('lang_auto') }, { value: 'fa', label: t('lang_fa') }, { value: 'en', label: t('lang_en') }]} onValueChange={value => { language.value = value }} /></div>
            <Button variant="filled" disabled={active.value || !isDesktop} icon={<FileUp />} onClick={() => void action('transcribe_file')}>{t('files_choose')}</Button></div>
          <p className={`hint${ffmpeg.value && !ffmpeg.value.available ? ' warn' : ''}`}>{ffmpeg.value?.available ? t('files_ffmpeg_ready') : t('files_ffmpeg_missing')}</p>
          <p className="hint">{t('files_ffmpeg_limit')}</p>
          <p className="hint">{t('files_wma_notice')}</p>
        </div>}
      {source.value === 'file' && /\.wma$/i.test(fileName.value) && s.state === 'error' && <p className="hint">{t('files_wma_error')}</p>}
      {statusMessage(s) && <p className={`message${s.state === 'error' ? ' error' : ''}`} role="status">{statusMessage(s)}</p>}
      {currentLanguage.value && <div className="panel-foot"><span>{t('engine_language')} <strong className="mono" dir="ltr">{currentLanguage.value}</strong></span></div>}
    </section>
    <TranscriptPanel emptyText={t('empty_file')} /><p className="privacy-note">{t('privacy_note')}</p>
  </div>
}
