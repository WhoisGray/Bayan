import { useEffect, useRef, useState } from 'react'
import { Button } from 'glisse'
import { Captions, Minus, Plus, Square } from 'lucide-react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { applySettings, settings, type CaptionState } from '../store'
import { t } from '../i18n'
import { createCaptionQueue } from '../caption-queue'
import { createCaptionReceiver, createCaptionRegistrationQueue } from '../caption-receiver'

const errors = {
  service_offline: 'caption_service_offline', model_missing: 'caption_model_missing',
  timed_out: 'caption_timed_out', client_missing: 'caption_client_missing', request_failed: 'caption_request_failed',
} as const
type Failure = (typeof errors)[keyof typeof errors]
const registerCaption = createCaptionRegistrationQueue()

/** Matching script and recognition language need no translation. */
export function captionTranslationTarget(state: CaptionState | undefined): 'original' | 'fa' | 'en' {
  const target = state?.target ?? 'original'
  if (target === 'original' || target !== state?.speechLanguage) return target
  const original = state.text || state.committed
  const script = target === 'fa' ? /\p{Script=Arabic}/u : /\p{Script=Latin}/u
  return (original.match(/\p{L}/gu) ?? []).every(letter => script.test(letter)) ? 'original' : target
}

function CaptionWords({ text }: { text: string }) {
  return text.split(/(\s+)/u).map((part, index) => index % 2 || !part
    ? part
    : <span key={`${index}:${part}`} data-word-arrival="">{part}</span>)
}

export default function CaptionWidget() {
  const [state, setState] = useState<CaptionState>()
  const [size, setSize] = useState(() => Math.max(14, Math.min(40, Number(localStorage.getItem('sttban.caption.size')) || 21)))
  const [translated, setTranslated] = useState('')
  const [failure, setFailure] = useState<Failure>()
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(0)
  const scroll = useRef<HTMLDivElement>(null)
  const original = state?.text || state?.committed || ''
  const target = state?.target ?? 'original'
  const translationTarget = captionTranslationTarget(state)
  const current = useRef({ original, translationTarget })
  current.current = { original, translationTarget }
  const scheduleRef = useRef<() => void>(() => {})
  const resetRef = useRef<() => void>(() => {})

  useEffect(() => {
    const id = crypto.randomUUID()
    const channel = new Channel<unknown>()
    const receiver = createCaptionReceiver(payload => {
      settings.locale = payload.locale
      settings.persianFont = payload.font
      setState(payload)
    })
    channel.onmessage = receiver.receive
    applySettings()
    const unregister = registerCaption(
      () => invoke('caption_register', { id, channel }),
      () => invoke('caption_unregister', { id }),
      error => console.error('Caption subscription failed:', error),
    )
    return () => { receiver.close(); unregister() }
  }, [])

  useEffect(() => {
    const queue = createCaptionQueue({
      current: () => current.current,
      translate: (text, target) => invoke<string>('translate_caption', { text, target }),
      onResult: setTranslated,
      onError: error => {
        setTranslated('')
        setFailure(typeof error === 'string' && Object.hasOwn(errors, error) ? errors[error as keyof typeof errors] : errors.request_failed)
      },
      onBusy: setBusy,
    })
    scheduleRef.current = queue.schedule
    resetRef.current = queue.reset
    return () => { queue.close(); scheduleRef.current = () => {}; resetRef.current = () => {} }
  }, [])

  useEffect(() => {
    resetRef.current()
    setTranslated('')
    setFailure(undefined)
  }, [translationTarget, retry])
  useEffect(() => { scheduleRef.current() }, [original, translationTarget, retry])

  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight }, [original, translated])
  function resize(change: number) {
    setSize(previous => {
      const next = Math.max(14, Math.min(40, previous + change))
      localStorage.setItem('sttban.caption.size', String(next))
      return next
    })
  }

  return <main className="caption-widget">
    <header>
      <span className="caption-label"><Captions size={16} />{t('caption_title')}</span>
      <div className="widget-tools">
        <Button aria-label={t('caption_smaller')} title={t('caption_smaller')} disabled={size <= 14} onClick={() => resize(-1)} icon={<Minus />} />
        <Button aria-label={t('caption_larger')} title={t('caption_larger')} disabled={size >= 40} onClick={() => resize(1)} icon={<Plus />} />
        <Button aria-label={t('caption_stop')} title={t('caption_stop')} onClick={() => { void getCurrentWindow().close() }} icon={<Square />} />
      </div>
    </header>
    <div ref={scroll} className="caption-body" style={{ fontSize: size + 'px' }}>
      {original ? <p dir="auto" className={translated && target !== 'original' ? 'secondary' : undefined}><CaptionWords text={original} /></p> : <p className="caption-placeholder">{state?.status.state === 'recording' ? t('caption_wait') : t('caption_connect')}</p>}
      {translated && target !== 'original' && <p dir={target === 'fa' ? 'rtl' : 'ltr'} aria-live="polite"><CaptionWords text={translated} /></p>}
      {busy && !translated && translationTarget !== 'original' && <small>{t('caption_translation')}</small>}
      {failure && <div className="translation-error" role="status">{t(failure)}
        <Button onClick={() => setRetry(value => value + 1)}>{t('caption_retry')}</Button>
        <Button onClick={() => { void invoke('caption_use_original').catch(() => {}) }}>{t('caption_use_original')}</Button></div>}
    </div>
  </main>
}
