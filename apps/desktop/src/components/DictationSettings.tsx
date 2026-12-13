import { useEffect, useState } from 'react'
import { Button, Switch } from 'glisse'
import { invoke } from '@tauri-apps/api/core'
import { Select } from './Select'
import { dictation, dictationErrorKey, refreshDictation, saveDictationSettings, type DictationSettings as Saved } from '../dictation'
import { shortcutFromKeys, shortcutLabel } from '../dictation-text'
import { history } from '../history'
import { t, type Key } from '../i18n'
import { runtime } from '../store'
import { useStoreRevision } from '../react-store'

export default function DictationSettings() {
  useStoreRevision()
  const [busy, setBusy] = useState(false)
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState<Key>()
  const mac = runtime.value?.os === 'macos'
  const label = <kbd className="mono" dir="ltr">{shortcutLabel(dictation.shortcut, mac)}</kbd>
  async function save(change: Partial<Saved>) {
    setBusy(true); setError(undefined)
    try { await saveDictationSettings(change) } catch (reason) { setError(dictationErrorKey(reason)) } finally { setBusy(false) }
  }
  useEffect(() => {
    const refresh = () => { void refreshDictation().catch(() => {}) }
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  function capture(event: React.KeyboardEvent) {
    if (!recording) return
    // Tab still leaves the button, so the keyboard is never trapped.
    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) return
    event.preventDefault(); event.stopPropagation()
    if (event.key === 'Escape') { setRecording(false); return }
    const shortcut = shortcutFromKeys(event.nativeEvent)
    if (!shortcut) return
    setRecording(false)
    void save({ shortcut })
  }
  return <section className="panel pad stack">
    <div className="setting">
      <div className="ai-notice"><h2>{t('dictation_setting')}</h2><p className="hint" id="dictation-note">{t('dictation_setting_note')}</p></div>
      <Switch className="smart-switch" dir="ltr" aria-label={t('dictation_setting')} aria-describedby="dictation-note" disabled={!dictation.loaded || busy} checked={dictation.enabled} onCheckedChange={enabled => void save({ enabled })} />
    </div>
    {dictation.enabled && <>
      <div className="setting">
        <div className="ai-notice"><h2>{t('dictation_shortcut')}</h2><p className="hint">{recording ? t('dictation_shortcut_press') : label}</p></div>
        <Button disabled={busy} aria-pressed={recording} onClick={() => setRecording(true)} onKeyDown={capture} onBlur={() => setRecording(false)}>{t(recording ? 'dictation_shortcut_waiting' : 'dictation_shortcut_change')}</Button>
      </div>
      {!dictation.shortcutReady && <p className="ai-result ai-bad" role="alert">{t('dictation_shortcut_taken')}</p>}
      <div className="setting setting-field">
        <h2>{t('dictation_mode')}</h2>
        <Select aria-label={t('dictation_mode')} disabled={busy} value={dictation.mode} items={[{ value: 'hold', label: t('dictation_mode_hold') }, { value: 'toggle', label: t('dictation_mode_toggle') }]}
          onValueChange={mode => { if (mode === 'hold' || mode === 'toggle') void save({ mode }) }} />
      </div>
      {mac && <div className="setting">
        <div className="ai-notice"><h2>{t('dictation_access')}</h2><p className={`hint${dictation.accessibility ? '' : ' warn'}`}>{t(dictation.accessibility ? 'dictation_access_ready' : 'dictation_access_missing')}</p></div>
        {!dictation.accessibility && <Button onClick={() => { setError(undefined); invoke('dictation_request_accessibility').catch(() => setError('dictation_error_settings')) }}>{t('dictation_access_open')}</Button>}
      </div>}
      {dictation.wayland && <p className="hint warn">{t('dictation_wayland')}</p>}
      <div className="setting">
        <div className="ai-notice"><h2>{t('dictation_history')}</h2><p className="hint" id="dictation-history-note">{t(history.enabled ? 'dictation_history_note' : 'dictation_history_off')}</p></div>
        <Switch className="smart-switch" dir="ltr" aria-label={t('dictation_history')} aria-describedby="dictation-history-note" disabled={busy || !history.enabled} checked={dictation.saveHistory && history.enabled} onCheckedChange={saveHistory => void save({ saveHistory })} />
      </div>
    </>}
    {error && <p className="ai-result ai-bad" role="alert">{t(error)}</p>}
  </section>
}
