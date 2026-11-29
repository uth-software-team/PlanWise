import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import {
  acceptAssignment,
  declineAssignment,
  isConfirmedAssignment,
  isValidAssignmentId,
  listPendingAssignments,
  normalizeDeclineReason,
  type Assignment,
} from './api/assignmentsApi'

/**
 * Pending assignment inbox of the signed-in user (FE-AS-02): `GET /assignments?status=PENDING`, then
 * `POST /assignments/{id}/accept|decline`. Every request carries `{token, epoch}`; the epoch changes on open, on a
 * token change and on close, so a late result of another page or account changes nothing. GETs also carry a
 * counter (the newest GET wins).
 *
 * A POST is sent once and never repeated. An item is removed only after a POST is confirmed. When the outcome is not
 * a plain success (409, 404, 5xx, network failure, unreadable 2xx) the item becomes non-actionable (`lockedIds`) and
 * the list is reloaded with a GET; the item is actionable again only if a successful reload shows it still PENDING.
 */
export type InboxState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** PENDING assignments with a valid id. On `error` this keeps the last good list. */
  items: Assignment[]
  error?: unknown
  /** Items whose accept/decline POST is in flight: both actions are disabled. */
  busyIds: readonly number[]
  /** Items whose outcome is unconfirmed: non-actionable until a successful reload shows them PENDING. */
  lockedIds: readonly number[]
}

/**
 * - `ok`: the POST was confirmed and the item was removed.
 * - `invalid`: blank decline reason; nothing was sent.
 * - `ignored`: the item is unknown, busy or locked; nothing was sent.
 * - `error`: a definite rejection (400/403/other 4xx); the item stays actionable.
 * - `recovered`: the outcome was not a plain success and the list was reloaded (GET only): `pending` = still PENDING
 *   (actionable again), `gone` = no longer pending, `unknown` = the reload failed (item stays locked).
 * - `stale`: the page or account changed meanwhile; the result was dropped.
 */
export type RespondResult =
  | { status: 'ok' }
  | { status: 'invalid' }
  | { status: 'ignored' }
  | { status: 'error'; error: unknown }
  | { status: 'recovered'; outcome: 'pending' | 'gone' | 'unknown'; error: unknown }
  | { status: 'stale' }

export type RefreshResult = 'ok' | 'error' | 'stale'

type LoadResult = RefreshResult | 'superseded'
type Context = { token: string; epoch: number }

const IDLE: InboxState = { status: 'idle', items: [], busyIds: [], lockedIds: [] }

let isOpen = false
let boundToken: string | null = null
let epoch = 0
let latest = 0
let latestLoad: Promise<LoadResult> = Promise.resolve('stale')
let snapshot: InboxState = IDLE
const listeners = new Set<() => void>()
let unsubscribeToken: (() => void) | null = null

// Confirmed removals: an older GET (started before the removal) must not bring the item back.
let clock = 0
const removedAt = new Map<number, number>()

function setSnapshot(next: InboxState): void {
  snapshot = next
  listeners.forEach((listener) => listener())
}

function currentContext(): Context | null {
  const token = getToken()
  return isOpen && token ? { token, epoch } : null
}

function isCurrent(ctx: Context): boolean {
  return isOpen && getToken() === ctx.token && epoch === ctx.epoch
}

function isInboxItem(value: unknown): value is Assignment & { id: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    isValidAssignmentId((value as Assignment).id) &&
    (value as Assignment).assignmentStatus === 'PENDING'
  )
}

function without(ids: readonly number[], id: number): number[] {
  return ids.filter((value) => value !== id)
}

/** GET for `ctx`; applied only while `ctx` is current and no newer GET was started meanwhile. */
function load(ctx: Context): Promise<LoadResult> {
  const id = ++latest
  const startClock = clock
  if (snapshot.status !== 'ready' && snapshot.items.length === 0) {
    setSnapshot({ ...snapshot, status: 'loading' })
  }
  const run = async (): Promise<LoadResult> => {
    try {
      const rows = await listPendingAssignments()
      if (!isCurrent(ctx)) return 'stale'
      if (id !== latest) return 'superseded'
      if (!Array.isArray(rows)) throw new Error('Unreadable assignment list')
      const items = rows
        .filter(isInboxItem)
        .filter((row) => (removedAt.get(row.id) ?? -1) <= startClock)
      // The reload is newer than every lock it can clear: a locked item still PENDING is actionable again,
      // a locked item that is absent is gone.
      setSnapshot({ status: 'ready', items, busyIds: snapshot.busyIds, lockedIds: [] })
      return 'ok'
    } catch (error) {
      if (!isCurrent(ctx)) return 'stale'
      if (id !== latest) return 'superseded'
      setSnapshot({ ...snapshot, status: 'error', error })
      return 'error'
    }
  }
  latestLoad = run()
  return latestLoad
}

/** Waits for the GET that decides the list when the one started here was overtaken by a newer GET. */
async function settled(first: Promise<LoadResult>, ctx: Context): Promise<RefreshResult> {
  let result = await first
  while (result === 'superseded') {
    if (!isCurrent(ctx)) return 'stale'
    result = await latestLoad
  }
  return result
}

/** New epoch: drops every in-flight result, clears the state and loads the list for the current token. */
function reset(): void {
  epoch += 1
  boundToken = getToken()
  removedAt.clear()
  const ctx = currentContext()
  if (!ctx) {
    setSnapshot(IDLE)
    return
  }
  setSnapshot({ status: 'loading', items: [], busyIds: [], lockedIds: [] })
  void load(ctx)
}

function onTokenChange(): void {
  if (isOpen && getToken() !== boundToken) reset()
}

/** Opens the inbox (page mount). Returns the function that closes it (page unmount). */
export function openInbox(): () => void {
  isOpen = true
  if (!unsubscribeToken) unsubscribeToken = subscribeToken(onTokenChange)
  reset()
  return closeInbox
}

/** Page unmount: invalidates every in-flight request and clears the list, dialogs' data and errors. */
export function closeInbox(): void {
  isOpen = false
  epoch += 1
  removedAt.clear()
  if (unsubscribeToken) {
    unsubscribeToken()
    unsubscribeToken = null
  }
  setSnapshot(IDLE)
}

/** Reloads the inbox with a GET only (never a write). */
export async function refreshInbox(): Promise<RefreshResult> {
  const ctx = currentContext()
  if (!ctx) return 'stale'
  return settled(load(ctx), ctx)
}

async function respond(
  assignmentId: number,
  send: () => Promise<Assignment>,
): Promise<RespondResult> {
  const ctx = currentContext()
  if (!ctx) return { status: 'stale' }
  const known = snapshot.items.some((item) => item.id === assignmentId)
  if (
    !known ||
    snapshot.busyIds.includes(assignmentId) ||
    snapshot.lockedIds.includes(assignmentId)
  ) {
    return { status: 'ignored' }
  }
  setSnapshot({ ...snapshot, busyIds: [...snapshot.busyIds, assignmentId] })

  let response: unknown
  let failure: unknown = null
  try {
    response = await send()
  } catch (error) {
    failure = error
  }
  if (!isCurrent(ctx)) return { status: 'stale' }

  if (failure === null && isConfirmedAssignment(response) && response.id === assignmentId) {
    clock += 1
    removedAt.set(assignmentId, clock)
    setSnapshot({
      ...snapshot,
      items: snapshot.items.filter((item) => item.id !== assignmentId),
      busyIds: without(snapshot.busyIds, assignmentId),
      lockedIds: without(snapshot.lockedIds, assignmentId),
    })
    return { status: 'ok' }
  }

  const conflictOrUnknown =
    failure === null ||
    !(failure instanceof ApiError) ||
    failure.status === 404 ||
    failure.status === 409 ||
    failure.status >= 500
  if (!conflictOrUnknown) {
    setSnapshot({ ...snapshot, busyIds: without(snapshot.busyIds, assignmentId) })
    return { status: 'error', error: failure }
  }

  // Conflict or unknown outcome: lock the item, then reload with a GET. The POST is never sent again.
  setSnapshot({
    ...snapshot,
    busyIds: without(snapshot.busyIds, assignmentId),
    lockedIds: [...without(snapshot.lockedIds, assignmentId), assignmentId],
  })
  const reload = await settled(load(ctx), ctx)
  if (reload === 'stale') return { status: 'stale' }
  if (reload === 'error') return { status: 'recovered', outcome: 'unknown', error: failure }
  const stillPending = snapshot.items.some((item) => item.id === assignmentId)
  return { status: 'recovered', outcome: stillPending ? 'pending' : 'gone', error: failure }
}

/** `POST /assignments/{id}/accept` for the assignment id (never the task id). */
export function acceptInboxAssignment(assignmentId: number): Promise<RespondResult> {
  return respond(assignmentId, () => acceptAssignment(assignmentId))
}

/** `POST /assignments/{id}/decline` with the trimmed reason; a blank reason sends nothing. */
export function declineInboxAssignment(
  assignmentId: number,
  rawReason: string,
): Promise<RespondResult> {
  const reason = normalizeDeclineReason(rawReason)
  if (reason === null) return Promise.resolve({ status: 'invalid' })
  return respond(assignmentId, () => declineAssignment(assignmentId, reason))
}

export function subscribeInbox(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getInboxSnapshot(): InboxState {
  return snapshot
}

export function usePendingInbox(): InboxState {
  return useSyncExternalStore(subscribeInbox, getInboxSnapshot)
}
