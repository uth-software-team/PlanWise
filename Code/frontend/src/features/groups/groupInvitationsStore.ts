import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'

import {
  inviteToGroup,
  isListableInvitation,
  listGroupInvitations,
  revokeInvitation,
  type GroupInvitation,
} from './api/invitationsApi'
import { createScopedStore, type Scope } from './scopedStore'

/**
 * The LEADER's PENDING invitations of the open group (WP-2a), with the rules of the group detail store (B2): each
 * request carries `{token, groupId, epoch}` and is applied only while that context is current; GETs carry a counter
 * (the newest GET wins).
 *
 * A POST is sent once and never repeated. While an invite is in flight (and its reload), another invite answers
 * `busy`; a revoke is `busy` per invitation. 403/404/409 reload the list by GET before the result is returned.
 */
export type GroupInvitationsState = {
  status: 'idle' | 'loading' | 'ready' | 'forbidden' | 'error'
  /** PENDING invitations with a valid id. `forbidden` keeps nothing; `error` keeps the last good list. */
  items: GroupInvitation[]
  error?: unknown
  /** An invite and the reload after it are in flight. */
  inviting: boolean
  /** Invitations whose revoke POST (and reload) are in flight. */
  busyIds: readonly number[]
}

/**
 * - `ok`: the POST was confirmed.
 * - `busy`: another invite (or this revoke) is in flight; nothing was sent.
 * - `stale`: the page, group or account changed meanwhile; the result was dropped.
 * - `error`: shown by the caller; for 403/404/409 the list was reloaded first.
 */
export type InvitationWriteResult =
  { status: 'ok' } | { status: 'busy' } | { status: 'stale' } | { status: 'error'; error: unknown }

const IDLE: GroupInvitationsState = { status: 'idle', items: [], inviting: false, busyIds: [] }
const LOADING: GroupInvitationsState = { ...IDLE, status: 'loading' }

const store = createScopedStore<GroupInvitationsState, number>(IDLE, LOADING)
let latest = 0

function isRecoverable(error: unknown): boolean {
  return error instanceof ApiError && [403, 404, 409].includes(error.status)
}

/** GET for `ctx`; applied only if `ctx` is still current and no newer GET was started meanwhile. */
async function load(ctx: Scope<number>): Promise<void> {
  const id = ++latest
  try {
    const page = await listGroupInvitations(ctx.key)
    if (!store.isCurrent(ctx) || id !== latest) return
    const rows = Array.isArray(page?.content) ? page.content : []
    store.set({
      ...store.get(),
      status: 'ready',
      error: undefined,
      items: rows.filter(isListableInvitation).filter((row) => row.status === 'PENDING'),
    })
  } catch (error) {
    if (!store.isCurrent(ctx) || id !== latest) return
    // 403/404: the caller no longer leads the group, so nothing of its invitations stays on screen.
    const gone = error instanceof ApiError && (error.status === 403 || error.status === 404)
    store.set({
      ...store.get(),
      status: gone ? 'forbidden' : 'error',
      items: gone ? [] : store.get().items,
      error,
    })
  }
}

/** Opens the invitations of `groupId` (panel mount). Returns the function that closes them (panel unmount). */
export function openGroupInvitations(groupId: number): () => void {
  return store.open(groupId, (ctx) => {
    void load(ctx)
  })
}

export function closeGroupInvitations(): void {
  store.close()
}

/** Reloads the list with a GET only (retry button). */
export function reloadGroupInvitations(): void {
  const ctx = store.scope()
  if (ctx) void load(ctx)
}

/** The shared write rule: send once, then reload after success or a recoverable 4xx; other errors release at once. */
async function write(
  ctx: Scope<number>,
  send: () => Promise<GroupInvitation>,
  begin: () => void,
  release: () => void,
): Promise<InvitationWriteResult> {
  begin()
  let failure: unknown = null
  let response: GroupInvitation | null = null
  try {
    response = await send()
  } catch (error) {
    failure = error
  }
  if (!store.isCurrent(ctx)) return { status: 'stale' }

  if (failure !== null && !isRecoverable(failure)) {
    release() // 400, 5xx, network: nothing to reload
    return { status: 'error', error: failure }
  }
  if (response !== null && !isListableInvitation(response)) {
    failure = new Error('Unreadable invitation response')
  }
  await load(ctx)
  if (!store.isCurrent(ctx)) return { status: 'stale' }
  release()
  return failure === null ? { status: 'ok' } : { status: 'error', error: failure }
}

/** LEADER invites an account by email; the list is reloaded and shows the new PENDING invitation. */
export async function inviteByEmail(email: string): Promise<InvitationWriteResult> {
  const ctx = store.scope()
  if (!ctx) return { status: 'stale' }
  if (store.get().inviting) return { status: 'busy' }
  return write(
    ctx,
    () => inviteToGroup(ctx.key, email),
    () => store.set({ ...store.get(), inviting: true }),
    () => store.set({ ...store.get(), inviting: false }),
  )
}

/** LEADER revokes a PENDING invitation; the list is reloaded. */
export async function revokePending(invitationId: number): Promise<InvitationWriteResult> {
  const ctx = store.scope()
  if (!ctx) return { status: 'stale' }
  const state = store.get()
  if (state.busyIds.includes(invitationId) || !state.items.some((i) => i.id === invitationId)) {
    return { status: 'busy' }
  }
  const without = () => store.get().busyIds.filter((id) => id !== invitationId)
  return write(
    ctx,
    () => revokeInvitation(ctx.key, invitationId),
    () => store.set({ ...store.get(), busyIds: [...store.get().busyIds, invitationId] }),
    () => store.set({ ...store.get(), busyIds: without() }),
  )
}

export const subscribeGroupInvitations = store.subscribe
export const getGroupInvitationsSnapshot = store.get

export function useGroupInvitations(): GroupInvitationsState {
  return useSyncExternalStore(store.subscribe, store.get)
}
