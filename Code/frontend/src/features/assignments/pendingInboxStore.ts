import { useSyncExternalStore } from 'react'

import { getGroupTask, type GroupTaskDetail } from '@/features/groups/api/groupTasksApi'
import type { TaskErrorCode } from '@/features/groups/groupTasksStore'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import {
  acceptAssignment,
  declineAssignment,
  isConfirmedAssignment,
  isValidAssignmentId,
  isValidTaskVersion,
  listPendingAssignments,
  normalizeDeclineReason,
  type Assignment,
} from './api/assignmentsApi'

export type ViewedPendingTask = {
  taskVersion: number
  groupId: number
  taskId: number
}

export type PendingDetailState =
  | { status: 'closed' }
  | { status: 'loading'; assignmentId: number; groupId: number; taskId: number }
  | {
      status: 'ready'
      assignmentId: number
      groupId: number
      taskId: number
      task: GroupTaskDetail
    }
  | {
      status: 'error'
      assignmentId: number
      groupId: number
      taskId: number
      code: TaskErrorCode
      error: unknown
    }

/**
 * Pending assignment inbox of the signed-in user (FE-AS-02 + WP-5): `GET /assignments?status=PENDING`,
 * `GET /groups/{groupId}/tasks/{taskId}` using `task.groupId` + `task.taskId`, then
 * `POST /assignments/{id}/accept` with `{ taskVersion }` from the displayed detail (or `decline`).
 *
 * Every request carries `{token, epoch}`; the epoch changes on open, on a token change and on close, so a late
 * result of another page or account changes nothing. Viewed state is cleared on account switch, close, or any
 * assignment change, and a POST is never repeated automatically.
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
  /** Full detail modal state for one pending assignment. */
  detail: PendingDetailState
  /** Viewed detail version per assignmentId; Accept is enabled only after full detail is shown. */
  viewedTasks: Readonly<Record<number, ViewedPendingTask>>
}

/**
 * - `ok`: the POST was confirmed and the item was removed.
 * - `detail-required`: full authorized detail has not been loaded and shown for this assignment yet.
 * - `invalid`: blank decline reason or missing displayed `taskVersion`; nothing was sent.
 * - `ignored`: the item is unknown, busy or locked; nothing was sent.
 * - `error`: a definite rejection (400/403/other 4xx); the item stays actionable.
 * - `recovered`: the outcome was not a plain success and the list was reloaded (GET only): `pending` = still PENDING
 *   (on 409 `STALE_VERSION`, the revised detail is reloaded and shown before waiting for a fresh click),
 *   `gone` = no longer pending, `unknown` = the reload failed (item stays locked).
 * - `stale`: the page or account changed meanwhile; the result was dropped.
 */
export type RespondResult =
  | { status: 'ok' }
  | { status: 'detail-required' }
  | { status: 'invalid' }
  | { status: 'ignored' }
  | { status: 'error'; error: unknown }
  | {
      status: 'recovered'
      outcome: 'pending' | 'gone' | 'unknown'
      error: unknown
      staleVersion?: boolean
      detailRefreshed?: boolean
    }
  | { status: 'stale' }

export type RefreshResult = 'ok' | 'error' | 'stale'

type LoadResult = RefreshResult | 'superseded'
type Context = { token: string; epoch: number }

const CLOSED_DETAIL: PendingDetailState = { status: 'closed' }

const IDLE: InboxState = {
  status: 'idle',
  items: [],
  busyIds: [],
  lockedIds: [],
  detail: CLOSED_DETAIL,
  viewedTasks: {},
}

let isOpen = false
let boundToken: string | null = null
let epoch = 0
let latest = 0
let latestDetail = 0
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

function detailErrorCodeOf(error: unknown): TaskErrorCode {
  if (error instanceof ApiError) {
    if (error.code === 'FORBIDDEN' || error.status === 403) return 'FORBIDDEN'
    if (error.code === 'RESOURCE_NOT_FOUND' || error.status === 404) return 'RESOURCE_NOT_FOUND'
  }
  return 'OTHER'
}

function reconcileViewedTasks(
  prev: Readonly<Record<number, ViewedPendingTask>>,
  items: readonly Assignment[],
): Record<number, ViewedPendingTask> {
  const next: Record<number, ViewedPendingTask> = {}
  for (const item of items) {
    if (!isValidAssignmentId(item.id)) continue
    const viewed = prev[item.id]
    if (!viewed) continue
    if (
      item.task?.groupId === viewed.groupId &&
      item.task?.taskId === viewed.taskId &&
      item.task?.taskVersion === viewed.taskVersion
    ) {
      next[item.id] = viewed
    }
  }
  return next
}

function withoutViewedTask(
  prev: Readonly<Record<number, ViewedPendingTask>>,
  assignmentId: number,
): Record<number, ViewedPendingTask> {
  if (!(assignmentId in prev)) return { ...prev }
  const next = { ...prev }
  delete next[assignmentId]
  return next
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
      const viewedTasks = reconcileViewedTasks(snapshot.viewedTasks, items)
      const currentDetail = snapshot.detail
      const detailItem =
        currentDetail.status !== 'closed'
          ? items.find((row) => row.id === currentDetail.assignmentId)
          : undefined
      const detailVersionChanged =
        currentDetail.status === 'ready' &&
        Boolean(detailItem) &&
        detailItem?.task?.taskVersion !== currentDetail.task.taskVersion
      const keepDetail =
        currentDetail.status === 'closed' || (Boolean(detailItem) && !detailVersionChanged)
      const nextDetail = keepDetail ? currentDetail : CLOSED_DETAIL
      if (nextDetail === CLOSED_DETAIL && currentDetail.status !== 'closed') {
        latestDetail += 1
      }
      // The reload is newer than every lock it can clear: a locked item still PENDING is actionable again,
      // a locked item that is absent is gone.
      setSnapshot({
        status: 'ready',
        items,
        busyIds: snapshot.busyIds,
        lockedIds: [],
        detail: nextDetail,
        viewedTasks,
      })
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

async function loadDetailFor(
  ctx: Context,
  assignmentId: number,
  groupId: number,
  taskId: number,
): Promise<boolean> {
  const detailTicket = ++latestDetail
  setSnapshot({
    ...snapshot,
    detail: { status: 'loading', assignmentId, groupId, taskId },
  })
  try {
    const task = await getGroupTask(groupId, taskId)
    if (!isCurrent(ctx) || detailTicket !== latestDetail) return false
    const stillListed = snapshot.items.some((row) => row.id === assignmentId)
    if (!stillListed) {
      setSnapshot({
        ...snapshot,
        detail: CLOSED_DETAIL,
        viewedTasks: withoutViewedTask(snapshot.viewedTasks, assignmentId),
      })
      return false
    }
    const nextViewed = isValidTaskVersion(task.taskVersion)
      ? {
          ...snapshot.viewedTasks,
          [assignmentId]: { taskVersion: task.taskVersion, groupId, taskId },
        }
      : withoutViewedTask(snapshot.viewedTasks, assignmentId)
    setSnapshot({
      ...snapshot,
      detail: { status: 'ready', assignmentId, groupId, taskId, task },
      viewedTasks: nextViewed,
    })
    return true
  } catch (error) {
    if (!isCurrent(ctx) || detailTicket !== latestDetail) return false
    setSnapshot({
      ...snapshot,
      detail: {
        status: 'error',
        assignmentId,
        groupId,
        taskId,
        code: detailErrorCodeOf(error),
        error,
      },
      viewedTasks: withoutViewedTask(snapshot.viewedTasks, assignmentId),
    })
    return false
  }
}

/** New epoch: drops every in-flight result, clears viewed state & open detail, and loads the list for the current token. */
function reset(): void {
  epoch += 1
  latestDetail += 1
  boundToken = getToken()
  removedAt.clear()
  const ctx = currentContext()
  if (!ctx) {
    setSnapshot(IDLE)
    return
  }
  setSnapshot({
    status: 'loading',
    items: [],
    busyIds: [],
    lockedIds: [],
    detail: CLOSED_DETAIL,
    viewedTasks: {},
  })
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

/** Page unmount: invalidates every in-flight request and clears the list, dialogs' data, viewed state and errors. */
export function closeInbox(): void {
  isOpen = false
  epoch += 1
  latestDetail += 1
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

/**
 * Loads full authorized Group Task detail (`GET /groups/{groupId}/tasks/{taskId}`) for a pending assignment
 * using `item.task.groupId` and `item.task.taskId`, recording the displayed `taskVersion` once shown.
 */
export async function openPendingDetail(assignmentId: number): Promise<boolean> {
  const ctx = currentContext()
  if (!ctx) return false
  const item = snapshot.items.find((row) => row.id === assignmentId)
  const groupId = item?.task?.groupId
  const taskId = item?.task?.taskId
  if (!item || !isValidAssignmentId(groupId) || !isValidAssignmentId(taskId)) return false
  return loadDetailFor(ctx, assignmentId, groupId, taskId)
}

/** Retries loading the currently open pending assignment detail. */
export async function reloadPendingDetail(): Promise<boolean> {
  const ctx = currentContext()
  if (!ctx || snapshot.detail.status === 'closed') return false
  const { assignmentId, groupId, taskId } = snapshot.detail
  return loadDetailFor(ctx, assignmentId, groupId, taskId)
}

/** Closes the pending assignment detail dialog; any in-flight detail GET is dropped. */
export function closePendingDetail(): void {
  latestDetail += 1
  if (snapshot.detail.status !== 'closed') {
    setSnapshot({ ...snapshot, detail: CLOSED_DETAIL })
  }
}

async function respond(
  assignmentId: number,
  send: () => Promise<Assignment>,
  staleVersionCleanup?: () => void,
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
    const closingDetail =
      snapshot.detail.status !== 'closed' && snapshot.detail.assignmentId === assignmentId
    if (closingDetail) latestDetail += 1
    setSnapshot({
      ...snapshot,
      items: snapshot.items.filter((item) => item.id !== assignmentId),
      busyIds: without(snapshot.busyIds, assignmentId),
      lockedIds: without(snapshot.lockedIds, assignmentId),
      detail: closingDetail ? CLOSED_DETAIL : snapshot.detail,
      viewedTasks: withoutViewedTask(snapshot.viewedTasks, assignmentId),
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

  const staleVersion =
    failure instanceof ApiError && failure.status === 409 && failure.code === 'STALE_VERSION'
  if (staleVersion) staleVersionCleanup?.()

  // Conflict or unknown outcome: lock the item, then reload with a GET. The POST is never sent again automatically.
  setSnapshot({
    ...snapshot,
    busyIds: without(snapshot.busyIds, assignmentId),
    lockedIds: [...without(snapshot.lockedIds, assignmentId), assignmentId],
    viewedTasks: staleVersion
      ? withoutViewedTask(snapshot.viewedTasks, assignmentId)
      : snapshot.viewedTasks,
  })
  const reload = await settled(load(ctx), ctx)
  if (reload === 'stale') return { status: 'stale' }
  if (reload === 'error') {
    return { status: 'recovered', outcome: 'unknown', error: failure, staleVersion }
  }
  const refreshedItem = snapshot.items.find((item) => item.id === assignmentId)
  if (!refreshedItem) {
    return { status: 'recovered', outcome: 'gone', error: failure, staleVersion }
  }

  // On STALE_VERSION while still PENDING: reload and show the revised detail, then wait for a fresh decision.
  if (staleVersion) {
    const groupId = refreshedItem.task?.groupId
    const taskId = refreshedItem.task?.taskId
    let detailRefreshed = false
    if (isValidAssignmentId(groupId) && isValidAssignmentId(taskId)) {
      detailRefreshed = await loadDetailFor(ctx, assignmentId, groupId, taskId)
      if (!isCurrent(ctx)) return { status: 'stale' }
    }
    return {
      status: 'recovered',
      outcome: 'pending',
      error: failure,
      staleVersion: true,
      detailRefreshed,
    }
  }

  return {
    status: 'recovered',
    outcome: 'pending',
    error: failure,
    staleVersion: false,
  }
}

/**
 * `POST /assignments/{id}/accept` with `{ taskVersion }` from the displayed detail.
 * Rejects immediately (`detail-required`) until full authorized detail has loaded and been shown.
 */
export function acceptInboxAssignment(assignmentId: number): Promise<RespondResult> {
  const item = snapshot.items.find((row) => row.id === assignmentId)
  if (!item) return Promise.resolve({ status: 'ignored' })
  if (snapshot.busyIds.includes(assignmentId) || snapshot.lockedIds.includes(assignmentId)) {
    return Promise.resolve({ status: 'ignored' })
  }
  const detailLoadingForItem =
    snapshot.detail.status === 'loading' && snapshot.detail.assignmentId === assignmentId
  if (detailLoadingForItem) return Promise.resolve({ status: 'ignored' })

  const viewed = snapshot.viewedTasks[assignmentId]
  if (!viewed || !isValidTaskVersion(viewed.taskVersion)) {
    return Promise.resolve({ status: 'detail-required' })
  }
  return respond(assignmentId, () => acceptAssignment(assignmentId, viewed.taskVersion))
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
