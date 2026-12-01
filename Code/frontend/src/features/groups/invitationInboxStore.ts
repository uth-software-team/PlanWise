import { useSyncExternalStore } from 'react'

import { isListableInvitation, listMyInvitations, type GroupInvitation } from './api/invitationsApi'
import { createScopedStore, type Scope } from './scopedStore'

/**
 * The signed-in user's PENDING group invitations (WP-2a inbox): `GET /group-invitations?status=PENDING`, paged. The
 * backend returns only the caller's own invitations. Each request carries `{token, epoch}` (the epoch changes on
 * open, on a token change and on close, so a late result of another page or account changes nothing); the newest GET
 * wins. This store never writes: accept and decline live on the detail page.
 */
export type InvitationInboxState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  page: number
  totalPages: number
  totalElements: number
  /** On `error` this keeps the last good page. */
  items: GroupInvitation[]
  error?: unknown
}

const IDLE: InvitationInboxState = {
  status: 'idle',
  page: 0,
  totalPages: 0,
  totalElements: 0,
  items: [],
}
const LOADING: InvitationInboxState = { ...IDLE, status: 'loading' }

const store = createScopedStore<InvitationInboxState, 'inbox'>(IDLE, LOADING)
let latest = 0

async function load(ctx: Scope<'inbox'>, page: number): Promise<void> {
  const id = ++latest
  const before = store.get()
  if (before.status !== 'ready') store.set({ ...before, status: 'loading' })
  try {
    const result = await listMyInvitations('PENDING', page)
    if (!store.isCurrent(ctx) || id !== latest) return
    const rows = Array.isArray(result?.content) ? result.content : []
    const totalPages = Number.isSafeInteger(result?.totalPages) ? (result.totalPages as number) : 0
    store.set({
      status: 'ready',
      page: Number.isSafeInteger(result?.page) ? (result.page as number) : page,
      totalPages,
      totalElements: Number.isSafeInteger(result?.totalElements)
        ? (result.totalElements as number)
        : rows.length,
      items: rows.filter(isListableInvitation).filter((row) => row.status === 'PENDING'),
    })
  } catch (error) {
    if (!store.isCurrent(ctx) || id !== latest) return
    store.set({ ...store.get(), status: 'error', error })
  }
}

/** Opens the inbox (page mount). Returns the function that closes it (page unmount). */
export function openInvitationInbox(): () => void {
  return store.open('inbox', (ctx) => {
    void load(ctx, 0)
  })
}

export function closeInvitationInbox(): void {
  store.close()
}

/** Reloads the current page with a GET (retry / "Tải lại"). */
export function reloadInvitationInbox(): void {
  const ctx = store.scope()
  if (ctx) void load(ctx, store.get().page)
}

/** Loads another page; the previous page stays visible until the response arrives. */
export function goToInvitationPage(page: number): void {
  const ctx = store.scope()
  if (ctx && page >= 0) void load(ctx, page)
}

export const subscribeInvitationInbox = store.subscribe
export const getInvitationInboxSnapshot = store.get

export function useInvitationInbox(): InvitationInboxState {
  return useSyncExternalStore(store.subscribe, store.get)
}
