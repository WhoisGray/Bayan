import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { lazy, Suspense, useEffect, useRef } from 'react'
import { Button, Dialog } from 'glisse'
import { AudioLines, FileAudio2, History as HistoryIcon, House, Info, NotebookPen, SlidersHorizontal } from 'lucide-react'
import { t, statusMessage, stateLabel, formatNumber } from './i18n'
import { active, answerQuestion, ffmpeg, question, runtime, settings, start, status, stop, syncNoiseReduction, view, type View } from './store'
import { loadHistory } from './history'
import { startDictation } from './dictation'
import { useStoreRevision } from './react-store'
import { version } from '../../../package.json'
import DesktopUpdate from './components/DesktopUpdate'
import brand from '../src-tauri/icons/128x128.png'

const Home = lazy(() => import('./views/HomeReact'))
const Live = lazy(() => import('./views/LiveView'))
const Files = lazy(() => import('./views/FilesView'))
const Editor = lazy(() => import('./views/EditorView'))
const History = lazy(() => import('./views/HistoryView'))
const Settings = lazy(() => import('./views/SettingsReact'))

function About() {
  return <div className="view"><header className="view-head"><div className="desk-head"><h1>{t('about_title')}</h1><bdi className="chip mono" dir="ltr">v{version}</bdi></div><p>{t('about_body')}</p></header>
    <section className="panel pad"><dl className="facts">
      {runtime.value && <><dt>{t('about_os')}</dt><dd><bdi className="mono" dir="ltr">{runtime.value.os}</bdi></dd><dt>{t('about_arch')}</dt><dd><bdi className="mono" dir="ltr">{runtime.value.architecture}</bdi></dd><dt>{t('about_cores')}</dt><dd>{formatNumber(runtime.value.logicalCores)}</dd></>}
      <dt>{t('about_ffmpeg')}</dt><dd><bdi className="mono" dir="ltr">{ffmpeg.value?.available ? ffmpeg.value.version : '—'}</bdi></dd><dt>{t('about_fonts')}</dt><dd>{t('about_fonts_value')}</dd>
    </dl></section></div>
}
const items = [
  { id: 'home', icon: House, label: 'nav_home' }, { id: 'live', icon: AudioLines, label: 'nav_live' },
  { id: 'files', icon: FileAudio2, label: 'nav_files' }, { id: 'editor', icon: NotebookPen, label: 'nav_editor' },
  { id: 'history', icon: HistoryIcon, label: 'nav_history' },
  { id: 'settings', icon: SlidersHorizontal, label: 'nav_settings' }, { id: 'about', icon: Info, label: 'nav_about' },
] as const
const screens = { home: Home, live: Live, files: Files, editor: Editor, history: History, settings: Settings, about: About }

export default function App() {
  useStoreRevision()
  const main = useRef<HTMLElement>(null)
  const selected: View = view.value
  const Screen = screens[selected]
  const title = t('appName')
  useEffect(() => {
    document.title = title
    if (isTauri()) void getCurrentWindow().setTitle(title).catch(() => {})
  }, [title])
  useEffect(() => { void start(); void loadHistory(); return stop }, [])
  useEffect(() => startDictation(), [])
  useEffect(() => syncNoiseReduction(), [])
  useEffect(() => { main.current?.scrollTo(0, 0) }, [selected])
  return <div className="studio-shell" data-glass={settings.glassMode}><aside className="studio-sidebar">
    <div className="brand"><img src={brand} width="46" height="46" alt="" /><div><strong>{t('appName')}</strong><small>{t('tagline')}<br /><bdi dir="ltr">v{version}</bdi></small></div></div>
    <nav aria-label={t('nav_label')}>{items.map(item => <button key={item.id} type="button" className={`${selected === item.id ? 'active' : ''} ${item.id === 'settings' ? 'utility' : ''}`} aria-current={selected === item.id ? 'page' : undefined} aria-label={t(item.label)} title={t(item.label)} onClick={() => { view.value = item.id }}><item.icon size={19} strokeWidth={1.75} /><span>{t(item.label)}</span></button>)}</nav>
    <div className="studio-status" role="status" title={statusMessage(status.value) || stateLabel(status.value.state)}><i className={`${status.value.state === 'recording' ? 'recording' : ''} ${active.value ? 'busy' : ''} ${status.value.state === 'error' ? 'error' : ''}`} /><span>{stateLabel(status.value.state)}</span></div>
  </aside><main ref={main} className="main"><DesktopUpdate showControls={selected === 'about'} /><Suspense fallback={null}><Screen /></Suspense>
    <Dialog open={question.open} onOpenChange={open => { if (!open) answerQuestion(false) }} title={question.title} description={question.message}
      actions={<><Button onClick={() => answerQuestion(false)}>{question.no || t('cancel')}</Button><Button destructive onClick={() => answerQuestion(true)}>{question.yes || t('ok')}</Button></>} /></main></div>
}
