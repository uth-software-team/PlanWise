import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'

import {
  acceptInvitation,
  declineInvitation,
  getInvitation,
  isListableInvitation,
  revokeInvitation,
  type GroupInvitation,
} from './api/invitationsApi'
import { createScopedStore, type Scope } from './scopedStore'

/**
 * One invitation on the shared detail route (WP-2a), seen by its recipient or by the current LEADER of its group.
 * Rules B2: each request carries `{token, invitationId, epoch}`; the newest GET wins.
 *
 * Accept, decline and revoke are sent once and never repeated: while one is in flight (`busy`) another answers
 * `busy`. A conflict or an unknown outcome (404, 409, 5xx, network, unreadable 2xx) reloads the invitation by GET
 * only; its terminal state is then shown, so a stale tab never acts twice.
 */
export type InvitationDetailState = {
  /** `unavailable`: 403/404, no data stays on screen (unknown id, someone else's, or a former LEADER). */
  status: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error'
  invitation: GroupInvitation | null
  error?: unknown
  busy: boolean
}

/**
 * - `ok`: the POST was confirmed and the invitation replaced by the response.
 * - `busy` / `ignored`: another action is in flight, or there is nothing to act on; nothing was sent.
 * - `error`: a definite rejection (400/other 4xx); the invitation is unchanged.
 * - `recovered`: the outcome was not a plain success; the invitation was reloaded by GET (`error` is the cause).
 * - `stale`: the page or account changed meanwhile; the result was dropped.
 */
export type InvitationActionResult =
  | { status: 'ok'; invitation: GroupInvitation }
  | { status: 'busy' }
  | { status: 'ignored' }
  | { status: 'error'; error: unknown }
  | { status: 'recovered'; error: unknown }
  | { status: 'stale' }

const IDLE: InvitationDetailState = { status: 'idle', invitation: null, busy: false }
const LOADING: InvitationDetailState = { ...IDLE, status: 'loading' }

const store = createScopedStore<InvitationDetailState, number>(IDLE, LOADING)
let latest = 0

async function load(ctx: Scope<number>): Promise<void> {
  const id = ++latest
  try {
    const invitation = await getInvitation(ctx.key)
    if (!store.isCurrent(ctx) || id !== latest) return
    if (!isListableInvitation(invitation) || invitation.id !== ctx.key) {
      throw new Error('Unreadable invitation')
    }
    store.set({ status: 'ready', invitation, busy: store.get().busy })
  } catch (error) {
    if (!store.isCurrent(ctx) || id !== latest) return
    const gone = error instanceof ApiError && (error.status === 403 || error.status === 404)
    store.set({
      status: gone ? 'unavailable' : 'error',
      invitation: gone ? null : store.get().invitation,
      error,
      busy: store.get().busy,
    })
  }
}

/** Opens invitation `invitationId` (page mount). Returns the function that closes it (page unmount). */
export function openInvitation(invitationId: number): () => void {
  return store.open(invitationId, (ctx) => {
    void load(ctx)
  })
}

export function closeInvitation(): void {
  store.close()
}

/** Reloads with a GET only (retry / "Tải lại"). */
export function reloadInvitation(): void {
  const ctx = store.scope()
  if (ctx) void load(ctx)
}

async function act(
  needsPending: boolean,
  send: (invitation: GroupInvitation) => Promise<GroupInvitation>,
): Promise<InvitationActionResult> {
  const ctx = store.scope()
  const state = store.get()
  const invitation = state.invitation
  if (!ctx || state.status !== 'ready' || !invitation) return { status: 'ignored' }
  if (state.busy) return { status: 'busy' }
  if (needsPending && invitation.status !== 'PENDING') return { status: 'ignored' }
  store.set({ ...state, busy: true })

  let response: unknown
  let failure: unknown = null
  try {
    response = await send(invitation)
  } catch (error) {
    failure = error
  }
  if (!store.isCurrent(ctx)) return { status: 'stale' }

  if (failure === null && isListableInvitation(response) && response.id === ctx.key) {
    store.set({ status: 'ready', invitation: response, busy: false })
    return { status: 'ok', invitation: response }
  }
  const definiteRejection =
    failure instanceof ApiError &&
    failure.status >= 400 &&
    failure.status < 500 &&
    failure.status !== 404 &&
    failure.status !== 409
  if (definiteRejection) {
    store.set({ ...store.get(), busy: false })
    return { status: 'error', error: failure }
  }
  // Conflict or unknown outcome: read the real state; the POST is never sent again.
  await load(ctx)
  if (!store.isCurrent(ctx)) return { status: 'stale' }
  store.set({ ...store.get(), busy: false })
  return { status: 'recovered', error: failure ?? new Error('Unreadable response') }
}

/** Recipient accepts: PENDING to ACCEPTED and membership. */
export function acceptCurrent(): Promise<InvitationActionResult> {
  return act(true, (invitation) => acceptInvitation(invitation.id as number))
}

/** Recipient declines. */
export function declineCurrent(): Promise<InvitationActionResult> {
  return act(true, (invitation) => declineInvitation(invitation.id as number))
}

/** LEADER revokes (uses the `groupId` of the management view; nothing is sent without it). */
export function revokeCurrent(): Promise<InvitationActionResult> {
  const groupId = store.get().invitation?.groupId
  if (typeof groupId !== 'number') return Promise.resolve({ status: 'ignored' })
  return act(true, (invitation) => revokeInvitation(groupId, invitation.id as number))
}

export const subscribeInvitation = store.subscribe
export const getInvitationSnapshot = store.get

export function useInvitation(): InvitationDetailState {
  return useSyncExternalStore(store.subscribe, store.get)
}
