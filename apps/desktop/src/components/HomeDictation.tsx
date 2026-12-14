import { useState } from 'react'
import { Mic } from 'lucide-react'
import { Button } from 'glisse'
import { dictation, dictationErrorKey, requestAccessibility, saveDictationSettings } from '../dictation'
import { shortcutLabel } from '../dictation-text'
import { t, type Key } from '../i18n'
import { runtime, view } from '../store'
import { useStoreRevision } from '../react-store'

/** Says whether dictation works now and offers the one step that is missing. */
export function HomeDictation() {
  useStoreRevision()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Key>()
  const mac = runtime.value?.os === 'macos'
  const [state, step, run]: [Key, Key | undefined, (() => Promise<unknown>)?] = !dictation.enabled ? ['home_dictation_off', 'home_dictation_turn_on', () => saveDictationSettings({ enabled: true })]
    : !dictation.shortcutReady ? ['dictation_shortcut_taken', undefined]
    : mac && !dictation.accessibility ? ['dictation_access_missing', 'dictation_access_open', requestAccessibility]
    : [dictation.mode === 'hold' ? 'home_dictation_hold' : 'home_dictation_toggle', undefined]
  async function act() {
    setBusy(true); setError(undefined)
    try { await run?.() } catch (reason) { setError(dictationErrorKey(reason)) } finally { setBusy(false) }
  }
  return <section className="studio-section home-dictation">
    <div>
      <h2><Mic size={19} />{t('dictation_setting')}{dictation.enabled && <kbd className="mono" dir="ltr">{shortcutLabel(dictation.shortcut, mac)}</kbd>}</h2>
      <p className={dictation.enabled && (step || !dictation.shortcutReady) ? 'hint warn' : 'hint'}>{t(state)}</p>
      {error && <p className="ai-result ai-bad" role="alert">{t(error)}</p>}
    </div>
    <div className="actions">
      {step && <Button variant="filled" disabled={busy || !dictation.loaded} onClick={() => void act()}>{t(step)}</Button>}
      <Button onClick={() => { view.value = 'settings' }}>{t('nav_settings')}</Button>
    </div>
  </section>
}
