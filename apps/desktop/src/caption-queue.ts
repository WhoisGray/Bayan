export type CaptionRequest = { original: string; translationTarget: 'original' | 'fa' | 'en' }

/** Coalesce changing captions while keeping at most one translation request in flight. */
export function createCaptionQueue(options: {
  current: () => CaptionRequest
  translate: (text: string, target: 'fa' | 'en') => Promise<string>
  onResult: (result: string) => void
  onError: (error: unknown) => void
  onBusy: (busy: boolean) => void
  delay?: number
}) {
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let busy = false
  let lastRequest = ''
  let failed = false
  let revision = 0
  const keyOf = ({ original, translationTarget }: CaptionRequest) => JSON.stringify([original, translationTarget])
  function schedule() {
    if (!closed && !timer) timer = setTimeout(() => { timer = undefined; void run() }, options.delay ?? 650)
  }
  async function run() {
    const request = options.current()
    if (busy || failed || !request.original || request.translationTarget === 'original') return
    const key = keyOf(request)
    if (key === lastRequest) return
    const requestRevision = revision
    lastRequest = key
    busy = true
    options.onBusy(true)
    try {
      const result = await options.translate(request.original, request.translationTarget)
      if (!closed && revision === requestRevision && key === keyOf(options.current())) options.onResult(result)
    } catch (error) {
      if (!closed && revision === requestRevision && key === keyOf(options.current())) {
        failed = true
        options.onError(error)
      }
    } finally {
      busy = false
      if (!closed) {
        options.onBusy(false)
        if (lastRequest !== keyOf(options.current())) schedule()
      }
    }
  }
  return {
    schedule,
    reset() { revision++; lastRequest = ''; failed = false },
    close() { closed = true; clearTimeout(timer) },
  }
}
