import { useEffect, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { applySettings, settings } from '../store'
import { t, type Key } from '../i18n'

const messages = {
  starting: 'dictation_starting', listening: 'dictation_listening', processing: 'dictation_processing', busy: 'dictation_busy', failed: 'dictation_failed',
  copied: 'dictation_copied', copied_raw: 'dictation_copied_raw', copied_partial: 'dictation_copied_partial', copied_permission: 'dictation_copied_permission', clipboard_failed: 'dictation_clipboard_failed',
} as const satisfies Record<string, Key>
type Shown = { code: keyof typeof messages; locale: 'fa' | 'en' }

/** Shows the state only. The window ignores clicks and never takes focus. */
export default function DictationIndicator() {
  const [shown, setShown] = useState<Shown>()
  useEffect(() => {
    const channel = new Channel<Shown>()
    channel.onmessage = next => {
      if (next.locale === 'fa' || next.locale === 'en') settings.locale = next.locale
      applySettings()
      setShown(next)
    }
    applySettings()
    invoke('dictation_watch', { channel }).catch(error => console.error('Dictation indicator is unavailable:', error))
  }, [])
  const code = shown && Object.hasOwn(messages, shown.code) ? shown.code : 'starting'
  return <main className="dictation-indicator" data-state={code} role="status"><i aria-hidden="true" /><span>{t(messages[code])}</span></main>
}
