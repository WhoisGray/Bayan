import { useSyncExternalStore } from 'react'

// One external store per webview. Mutations are batched before notifying React.
let revision = 0
let pending = false
const subscribers = new Set<() => void>()
const proxies = new WeakMap<object, object>()
function changed() {
  revision++
  if (pending) return
  pending = true
  queueMicrotask(() => { pending = false; for (const listener of [...subscribers]) listener() })
}
export function subscribe(listener: () => void) {
  subscribers.add(listener)
  return () => { subscribers.delete(listener) }
}
export function useStoreRevision() {
  return useSyncExternalStore(subscribe, () => revision, () => 0)
}
export function useStoreSelector<T extends string | number | boolean>(select: () => T) {
  return useSyncExternalStore(subscribe, select, select)
}
export function reactive<T extends object>(value: T): T {
  const existing = proxies.get(value)
  if (existing) return existing as T
  const proxy = new Proxy(value, {
    get(target, key, receiver) {
      const result = Reflect.get(target, key, receiver)
      return result && typeof result === 'object' ? reactive(result) : result
    },
    set(target, key, next, receiver) {
      const old = Reflect.get(target, key, receiver)
      const ok = Reflect.set(target, key, next, receiver)
      if (ok && !Object.is(old, next)) changed()
      return ok
    },
    deleteProperty(target, key) {
      const had = Reflect.has(target, key)
      const ok = Reflect.deleteProperty(target, key)
      if (ok && had) changed()
      return ok
    },
  })
  proxies.set(value, proxy)
  proxies.set(proxy, proxy)
  return proxy
}
export function ref<T>(value: T): { value: T } { return reactive({ value }) }
export function computed<T>(get: () => T): { readonly value: T } { return { get value() { return get() } } }
