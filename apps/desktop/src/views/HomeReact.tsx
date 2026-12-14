import { Cpu, NotebookPen, ShieldCheck } from 'lucide-react'
import { Button, Glass } from 'glisse'
import { t, formatNumber } from '../i18n'
import { action, active, ffmpeg, isDesktop, runtime, settings, transcript, view } from '../store'
import { useStoreRevision } from '../react-store'
import { segmentText } from '../../../../packages/transcript-utils/index.ts'
import { HomeActions } from '../components/HomeActions'
import { HomeDictation } from '../components/HomeDictation'
import wave from '../assets/studio-wave.webp'

export default function HomeReact() {
  useStoreRevision()
  const preview = transcript.value.segments.at(-1)
  const wordCount = transcript.value.segments.reduce((sum, segment) => sum + segment.words.length, 0)
  function openFile() {
    view.value = 'files'
    if (isDesktop && !active.value) void action('transcribe_file')
  }
  return <div className="view studio-home">
    <header className="desk-head"><h1>{t('home_title')}</h1><span className="device-label"><ShieldCheck size={16} />{t('badge_device')}</span></header>
    <section className="studio-hero" aria-label={t('home_studio')}>
      {/* Use the composited backdrop so the glass sees the RTL reflection too. */}
      <img src={wave} className="studio-wave" width="1600" height="598" alt="" fetchPriority="high" />
      <Glass className="studio-intro" tint="#062726" data-theme="dark" variant={settings.glassMode}><h2>{t('home_studio')}</h2><p>{t('home_intro')}</p></Glass>
      <HomeActions live={t('nav_live')} file={t('home_open_file')} onLive={() => { view.value = 'live' }} onFile={openFile} />
    </section>
    <HomeDictation />
    <div className="studio-summary">
      <section className="studio-section transcript-summary">
        <h2><NotebookPen size={19} />{t('home_last')}</h2>
        {preview ? <>
          <p className="recent-preview" dir="auto">{segmentText(preview, 'edited')}</p>
          <div className="summary-actions"><span>{formatNumber(wordCount)} {t('stat_words')}</span>
            <Button onClick={() => { view.value = 'editor' }}>{t('home_open_editor')}</Button></div>
        </> : <div className="empty-sheet">
          <div className="paper-lines" aria-hidden="true"><span></span><span></span><span></span></div>
          <p>{t('home_last_empty')}</p>
        </div>}
      </section>
      <section className="studio-section">
        <h2><Cpu size={19} />{t('home_system')}</h2>
        <dl className="device-facts">
          <div><dt>{t('home_engine')}</dt><dd>{t('home_engine_value')}</dd></div>
          <div><dt>{t('home_hardware')}</dt><dd dir="auto">{runtime.value ? `${runtime.value.architecture} · ${formatNumber(runtime.value.logicalCores)} ${t('home_cores')}` : '…'}</dd></div>
          <div><dt>FFmpeg</dt><dd>{ffmpeg.value ? t(ffmpeg.value.available ? 'home_ffmpeg_found' : 'home_ffmpeg_missing') : '…'}</dd></div>
        </dl>
      </section>
    </div>
  </div>
}
