import type { CaptionState } from './store'

const fonts = new Set(['vazirmatn', 'estedad', 'sahel', 'shabnam', 'samim', 'parastoo', 'gandom', 'naskh'])
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function validSnapshot(value: unknown): value is CaptionState {
  if (!record(value) || !record(value.status)) return false
  return typeof value.text === 'string' && typeof value.committed === 'string'
    && typeof value.speechLanguage === 'string'
    && (value.target === 'original' || value.target === 'fa' || value.target === 'en')
    && (value.locale === 'fa' || value.locale === 'en')
    && typeof value.font === 'string' && fonts.has(value.font)
    && typeof value.status.state === 'string'
    && (value.status.code === undefined || typeof value.status.code === 'string')
    && (value.status.message === undefined || typeof value.status.message === 'string')
}

/** One fence per channel; invalid messages never advance it. */
export function createCaptionReceiver(onSnapshot: (snapshot: CaptionState) => void) {
  let epoch = 0
  let revision = -1
  let closed = false
  return {
    receive(message: unknown) {
      if (closed || !record(message) || message.type !== 'snapshot'
        || !Number.isSafeInteger(message.epoch) || (message.epoch as number) < 1
        || !Number.isSafeInteger(message.revision) || (message.revision as number) < 0
        || !validSnapshot(message.snapshot)) return
      const nextEpoch = message.epoch as number
      const nextRevision = message.revision as number
      if (nextEpoch < epoch || (nextEpoch === epoch && nextRevision <= revision)) return
      epoch = nextEpoch
      revision = nextRevision
      onSnapshot(message.snapshot)
    },
    close() { closed = true },
  }
}

/** Serialize registration and cleanup, including React Strict Mode effect replay. */
export function createCaptionRegistrationQueue() {
  let queue: Promise<void> = Promise.resolve()
  return (register: () => Promise<void>, unregister: () => Promise<void>, onError: (error: unknown) => void) => {
    let closed = false
    let registered = false
    queue = queue.then(async () => {
      if (closed) return
      try { await register(); registered = true } catch (error) { if (!closed) onError(error) }
    })
    return () => {
      closed = true
      queue = queue.then(async () => { if (registered) await unregister().catch(() => {}) })
    }
  }
}
