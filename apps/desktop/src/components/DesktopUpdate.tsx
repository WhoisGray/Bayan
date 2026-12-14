import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { relaunch } from '@tauri-apps/plugin-process'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { t } from '../i18n'
import { active, ask, hasTranscript, runtime } from '../store'

type Phase = 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing' | 'installed' | 'failed'

export default function DesktopUpdate({ showControls }: { showControls: boolean }) {
  const os = runtime.value?.os
  const supported = os === 'macos' || os === 'windows'
  const started = useRef(false)
  const update = useRef<Update | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [version, setVersion] = useState('')
  const [percent, setPercent] = useState<number>()

  const checkForUpdate = useCallback(async () => {
    setPhase('checking')
    try {
      const previous = update.current
      update.current = null
      if (previous) await previous.close()
      const result = await check({ timeout: 15_000 })
      update.current = result
      setVersion(result?.version ?? '')
      setPhase(result ? 'available' : 'current')
    } catch (error) {
      console.warn('Bayan update check failed', error)
      setPhase('failed')
    }
  }, [])

  useEffect(() => {
    if (!supported || started.current) return
    started.current = true
    void checkForUpdate()
  }, [supported, checkForUpdate])

  async function download() {
    if (!update.current) return
    setPercent(undefined)
    setPhase('downloading')
    let length = 0
    let received = 0
    try {
      await update.current.download(event => {
        if (event.event === 'Started') length = event.data.contentLength ?? 0
        if (event.event === 'Progress') {
          received += event.data.chunkLength
          if (length > 0) setPercent(Math.min(100, Math.floor(received * 100 / length)))
        }
      }, { timeout: 300_000 })
      setPhase('ready')
    } catch (error) {
      console.warn('Bayan update download failed', error)
      setPhase('failed')
    }
  }

  async function install() {
    if (active.value || !update.current) return
    if (hasTranscript.value && !await ask(t('update_install'), t('update_restart_warning'))) return
    if (active.value) return
    setPhase('installing')
    try {
      await update.current.install()
      setPhase('installed')
    } catch (error) {
      console.warn('Bayan update installation failed', error)
      setPhase('failed')
      return
    }
    await restart()
  }

  async function restart() {
    if (active.value) return
    try {
      await relaunch()
    } catch (error) {
      console.warn('Bayan restart failed', error)
    }
  }

  const notice = {
    idle: '', checking: t('update_checking'), current: t('update_current'),
    available: t('update_available'), downloading: t('update_downloading'), ready: t('update_ready'),
    installing: t('update_installing'), installed: t('update_installed'), failed: t('update_failed'),
  }[phase]
  // Linux has no in-app update; About still offers the release page there.
  if (!runtime.value || (!supported && !showControls) || (!showControls && !['available', 'downloading', 'ready', 'installing', 'installed'].includes(phase))) return null

  return <section className="panel pad desktop-update" aria-label={t('update_check')}>
    <div role="status">
      {notice} {version && ['available', 'downloading', 'ready'].includes(phase) && <bdi dir="ltr">v{version}</bdi>}
      {phase === 'downloading' && percent !== undefined && <bdi dir="ltr"> {percent}%</bdi>}
    </div>
    {phase === 'available' && <button className="ghost" onClick={download}>{t('update_download')}</button>}
    {phase === 'ready' && <button className="ghost" disabled={active.value} onClick={install}>{t('update_install')}</button>}
    {phase === 'installed' && <button className="ghost" disabled={active.value} onClick={restart}>{t('update_restart')}</button>}
    {showControls && supported && ['idle', 'current', 'failed'].includes(phase) && <button className="ghost" onClick={checkForUpdate}>{t('update_check')}</button>}
    {(showControls || phase === 'available') && <button className="ghost" onClick={() => { invoke('open_releases').catch(() => setPhase('failed')) }}>{t('update_github')}</button>}
  </section>
}
