/** Coalesce snapshots; after a timeout, detach the old request and retry with a newer revision. */
export function createCaptionPublisher<T>(options: {
  publish: (snapshot: T, revision: number) => Promise<unknown>
  onError: (error: unknown) => void
  onSuccess?: () => void
  retryDelays?: number[]
  timeoutMs?: number
}) {
  const delays = options.retryDelays ?? [100, 300]
  const timeoutMs = options.timeoutMs ?? 10_000
  let enabled = false
  let pending: { value: T; revision: number } | undefined
  let revision = 0
  let failures = 0
  // Never accumulate unbounded unresolved IPC calls, including across stop/start.
  let detached = 0
  const maxDetached = 2
  let timer: ReturnType<typeof setTimeout> | undefined
  let active: { watchdog: ReturnType<typeof setTimeout>; detached: boolean } | undefined

  function drain() {
    if (!enabled || active || timer || !pending) return
    if (detached >= maxDetached) { options.onError(new Error('Caption IPC is stalled; restart the app')); return }
    const request = pending
    pending = undefined
    const current = { watchdog: undefined as unknown as ReturnType<typeof setTimeout>, detached: false }
    active = current
    function failed(error: unknown) {
      if (active !== current) return
      clearTimeout(current.watchdog)
      active = undefined
      if (enabled && request.revision === revision && !pending) {
        if (failures < delays.length) {
          pending = { value: request.value, revision: ++revision }
          const delay = delays[failures++]
          timer = setTimeout(() => { timer = undefined; drain() }, delay)
        } else {
          failures = 0
          options.onError(error)
        }
      }
      drain()
    }
    current.watchdog = setTimeout(() => {
      current.detached = true
      detached++
      failed(new Error('Caption publication timed out'))
    }, timeoutMs)
    let publication: Promise<unknown>
    try { publication = options.publish(request.value, request.revision) } catch (error) { failed(error); return }
    void publication.then(() => {
      if (current.detached) { detached--; current.detached = false; drain(); return }
      if (active !== current) return
      clearTimeout(current.watchdog)
      active = undefined
      failures = 0
      if (enabled && request.revision === revision && !pending) options.onSuccess?.()
      drain()
    }, error => {
      if (current.detached) { detached--; current.detached = false; drain(); return }
      failed(error)
    })
  }
  return {
    start() { enabled = true; drain() },
    enqueue(value: T) {
      if (!enabled) return
      pending = { value, revision: ++revision }
      failures = 0
      if (timer !== undefined) { clearTimeout(timer); timer = undefined }
      drain()
    },
    stop() {
      enabled = false
      revision++
      pending = undefined
      failures = 0
      if (timer !== undefined) { clearTimeout(timer); timer = undefined }
      if (active) { clearTimeout(active.watchdog); active.detached = true; detached++; active = undefined }
    },
  }
}
