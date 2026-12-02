import { getToken, subscribeToken } from '@/lib/auth-token'

/**
 * The request context of a page store (rules B2): a result is applied only while the same token, the same open key
 * (group or invitation id) and the same epoch are current. The epoch changes on open, on a token change and on
 * close, so a late response of another page, record or account changes nothing.
 */
export type Scope<K> = { token: string; key: K; epoch: number }

export type ScopedStore<S, K> = {
  get: () => S
  set: (next: S) => void
  subscribe: (listener: () => void) => () => void
  /** Opens `key`: new epoch, `loading` state, then `start(scope)`. Returns the function that closes it. */
  open: (key: K, start: (scope: Scope<K>) => void) => () => void
  close: () => void
  /** The current scope, or null when closed or signed out. */
  scope: () => Scope<K> | null
  isCurrent: (scope: Scope<K>) => boolean
}

export function createScopedStore<S, K>(idle: S, loading: S): ScopedStore<S, K> {
  let isOpen = false
  let openKey: K | undefined
  let boundToken: string | null = null
  let epoch = 0
  let snapshot = idle
  let starter: (scope: Scope<K>) => void = () => {}
  let unsubscribeToken: (() => void) | null = null
  const listeners = new Set<() => void>()

  function set(next: S): void {
    snapshot = next
    listeners.forEach((listener) => listener())
  }

  function scope(): Scope<K> | null {
    const token = getToken()
    return isOpen && token ? { token, key: openKey as K, epoch } : null
  }

  function isCurrent(ctx: Scope<K>): boolean {
    return isOpen && getToken() === ctx.token && epoch === ctx.epoch && Object.is(openKey, ctx.key)
  }

  /** New epoch: drops every in-flight result, clears the state and starts again for the current token. */
  function restart(): void {
    epoch += 1
    boundToken = getToken()
    const ctx = scope()
    if (!ctx) {
      set(idle)
      return
    }
    set(loading)
    starter(ctx)
  }

  function close(): void {
    isOpen = false
    epoch += 1
    if (unsubscribeToken) {
      unsubscribeToken()
      unsubscribeToken = null
    }
    set(idle)
  }

  function open(key: K, start: (ctx: Scope<K>) => void): () => void {
    isOpen = true
    openKey = key
    starter = start
    if (!unsubscribeToken) {
      unsubscribeToken = subscribeToken(() => {
        if (isOpen && getToken() !== boundToken) restart()
      })
    }
    restart()
    return close
  }

  return {
    get: () => snapshot,
    set,
    subscribe,
    open,
    close,
    scope,
    isCurrent,
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
}
