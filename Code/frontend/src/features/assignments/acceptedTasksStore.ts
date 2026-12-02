import { useSyncExternalStore } from 'react'

import { getGroupTask, type GroupTaskDetail } from '@/features/groups/api/groupTasksApi'
import type { TaskErrorCode } from '@/features/groups/groupTasksStore'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import {
  changeAssignedTaskStatus,
  isAssigneeTaskStatus,
  isValidAssignmentId,
  isValidTaskVersion,
  listAcceptedAssignments,
  type AssigneeTaskStatus,
  type Assignment,
} from './api/assignmentsApi'

export type AcceptedDetailState =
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
 * Accepted assignments of the signed-in user (FE-3, demo 4.9/4.12 + WP-5): `GET /assignments?status=ACCEPTED`,
 * `GET /groups/{groupId}/tasks/{taskId}` using `task.groupId` + `task.taskId`, and
 * `PATCH /assignments/{id}/task-status` with the task's `taskVersion` (AS-03).
 *
 * Every request carries `{token, epoch}` (the epoch changes on open, on a token change and on close), the newest
 * GET wins, and a PATCH is sent once and never repeated.
 */
export type AcceptedState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** ACCEPTED assignments with a valid id. On `error` this keeps the last good list. */
  items: Assignment[]
  error?: unknown
  /** Items whose PATCH is in flight. */
  busyIds: readonly number[]
  /** Items whose outcome is unconfirmed: non-actionable until a successful reload. */
  lockedIds: readonly number[]
  /** Full detail modal state for one accepted assignment. */
  detail: AcceptedDetailState
}

/**
 * - `ok`: the PATCH was confirmed; the item shows the new status and version.
 * - `invalid`: not an assignee status, or the item cannot be changed (no valid version, task CANCELLED); nothing sent.
 * - `ignored`: unknown, busy or locked item, or the status is already the current one; nothing sent.
 * - `error`: a definite rejection; the item is unchanged and stays actionable.
 * - `recovered`: conflict or unknown outcome, the list was reloaded (GET only): `present` = the item is still
 *   accepted (fresh data), `gone` = it left the list, `unknown` = the reload failed (item stays locked).
 * - `stale`: the page or account changed meanwhile; the result was dropped.
 */
export type ChangeResult =
  | { status: 'ok'; item: Assignment }
  | { status: 'invalid' }
  | { status: 'ignored' }
  | { status: 'error'; error: unknown }
  | { status: 'recovered'; outcome: 'present' | 'gone' | 'unknown'; error: unknown }
  | { status: 'stale' }

export type RefreshResult = 'ok' | 'error' | 'stale'

type LoadResult = RefreshResult | 'superseded'
type Context = { token: string; epoch: number }

const CLOSED_DETAIL: AcceptedDetailState = { status: 'closed' }

const IDLE: AcceptedState = {
  status: 'idle',
  items: [],
  busyIds: [],
  lockedIds: [],
  detail: CLOSED_DETAIL,
}

let isOpen = false
let boundToken: string | null = null
let epoch = 0
let latest = 0
let latestDetail = 0
let latestLoad: Promise<LoadResult> = Promise.resolve('stale')
let snapshot: AcceptedState = IDLE
const listeners = new Set<() => void>()
let unsubscribeToken: (() => void) | null = null

function setSnapshot(next: AcceptedState): void {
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

function isAcceptedItem(value: unknown): value is Assignment & { id: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    isValidAssignmentId((value as Assignment).id) &&
    (value as Assignment).assignmentStatus === 'ACCEPTED'
  )
}

/** True when the assignee may change this item's task status (valid version, task not CANCELLED). */
export function canChangeTaskStatus(item: Assignment): boolean {
  return (
    isValidAssignmentId(item.id) &&
    isValidTaskVersion(item.task?.taskVersion) &&
    isAssigneeTaskStatus(item.task?.taskStatus)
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

/** GET for `ctx`; applied only while `ctx` is current and no newer GET was started meanwhile. */
function load(ctx: Context): Promise<LoadResult> {
  const id = ++latest
  if (snapshot.status !== 'ready' && snapshot.items.length === 0) {
    setSnapshot({ ...snapshot, status: 'loading' })
  }
  const run = async (): Promise<LoadResult> => {
    try {
      const rows = await listAcceptedAssignments()
      if (!isCurrent(ctx)) return 'stale'
      if (id !== latest) return 'superseded'
      if (!Array.isArray(rows)) throw new Error('Unreadable assignment list')
      const items = rows.filter(isAcceptedItem)
      const currentDetail = snapshot.detail
      const detailStillPresent =
        currentDetail.status !== 'closed' &&
        items.some((row) => row.id === currentDetail.assignmentId)
      const nextDetail =
        currentDetail.status === 'closed' || detailStillPresent ? currentDetail : CLOSED_DETAIL
      if (nextDetail === CLOSED_DETAIL && currentDetail.status !== 'closed') {
        latestDetail += 1
      }
      // A successful reload is newer than every lock it can clear.
      setSnapshot({
        status: 'ready',
        items,
        busyIds: snapshot.busyIds,
        lockedIds: [],
        detail: nextDetail,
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
      setSnapshot({ ...snapshot, detail: CLOSED_DETAIL })
      return false
    }
    setSnapshot({
      ...snapshot,
      detail: { status: 'ready', assignmentId, groupId, taskId, task },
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
    })
    return false
  }
}

/** New epoch: drops every in-flight result, clears the state and loads the list for the current token. */
function reset(): void {
  epoch += 1
  latestDetail += 1
  boundToken = getToken()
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
  })
  void load(ctx)
}

function onTokenChange(): void {
  if (isOpen && getToken() !== boundToken) reset()
}

/** Opens the list (section mount). Returns the function that closes it (unmount). */
export function openAccepted(): () => void {
  isOpen = true
  if (!unsubscribeToken) unsubscribeToken = subscribeToken(onTokenChange)
  reset()
  return closeAccepted
}

/** Unmount: invalidates every in-flight request and clears the list, detail and errors. */
export function closeAccepted(): void {
  isOpen = false
  epoch += 1
  latestDetail += 1
  if (unsubscribeToken) {
    unsubscribeToken()
    unsubscribeToken = null
  }
  setSnapshot(IDLE)
}

/** Reloads the list with a GET only (never a write), e.g. after an assignment was accepted in the inbox. */
export async function refreshAccepted(): Promise<RefreshResult> {
  const ctx = currentContext()
  if (!ctx) return 'stale'
  return settled(load(ctx), ctx)
}

/** Opens full Group Task detail for an accepted assignment using `item.task.groupId` and `item.task.taskId`. */
export async function openAcceptedDetail(assignmentId: number): Promise<boolean> {
  const ctx = currentContext()
  if (!ctx) return false
  const item = snapshot.items.find((row) => row.id === assignmentId)
  const groupId = item?.task?.groupId
  const taskId = item?.task?.taskId
  if (!item || !isValidAssignmentId(groupId) || !isValidAssignmentId(taskId)) return false
  return loadDetailFor(ctx, assignmentId, groupId, taskId)
}

/** Retries loading the currently open accepted assignment detail. */
export async function reloadAcceptedDetail(): Promise<boolean> {
  const ctx = currentContext()
  if (!ctx || snapshot.detail.status === 'closed') return false
  const { assignmentId, groupId, taskId } = snapshot.detail
  return loadDetailFor(ctx, assignmentId, groupId, taskId)
}

/** Closes the accepted assignment detail dialog; any in-flight detail GET is dropped. */
export function closeAcceptedDetail(): void {
  latestDetail += 1
  if (snapshot.detail.status !== 'closed') {
    setSnapshot({ ...snapshot, detail: CLOSED_DETAIL })
  }
}

/** `PATCH /assignments/{id}/task-status` for the assignment id with the item's current `taskVersion`. */
export async function changeTaskStatus(
  assignmentId: number,
  nextStatus: AssigneeTaskStatus,
): Promise<ChangeResult> {
  const ctx = currentContext()
  if (!ctx) return { status: 'stale' }
  const item = snapshot.items.find((candidate) => candidate.id === assignmentId)
  if (
    !item ||
    snapshot.busyIds.includes(assignmentId) ||
    snapshot.lockedIds.includes(assignmentId)
  ) {
    return { status: 'ignored' }
  }
  if (!isAssigneeTaskStatus(nextStatus) || !canChangeTaskStatus(item)) return { status: 'invalid' }
  if (item.task?.taskStatus === nextStatus) return { status: 'ignored' }
  const version = item.task?.taskVersion as number
  setSnapshot({ ...snapshot, busyIds: [...snapshot.busyIds, assignmentId] })

  let response: unknown
  let failure: unknown = null
  try {
    response = await changeAssignedTaskStatus(assignmentId, nextStatus, version)
  } catch (error) {
    failure = error
  }
  if (!isCurrent(ctx)) return { status: 'stale' }

  if (failure === null && isAcceptedItem(response) && response.id === assignmentId) {
    let nextDetail = snapshot.detail
    if (nextDetail.status === 'ready' && nextDetail.assignmentId === assignmentId) {
      nextDetail = {
        ...nextDetail,
        task: {
          ...nextDetail.task,
          status: response.task?.taskStatus ?? nextDetail.task.status,
          taskVersion: isValidTaskVersion(response.task?.taskVersion)
            ? response.task.taskVersion
            : nextDetail.task.taskVersion,
        },
      }
    }
    setSnapshot({
      ...snapshot,
      items: snapshot.items.map((candidate) =>
        candidate.id === assignmentId ? response : candidate,
      ),
      busyIds: without(snapshot.busyIds, assignmentId),
      detail: nextDetail,
    })
    return { status: 'ok', item: response }
  }

  const conflictOrUnknown =
    failure === null ||
    !(failure instanceof ApiError) ||
    failure.status === 403 ||
    failure.status === 404 ||
    failure.status === 409 ||
    failure.status >= 500
  if (!conflictOrUnknown) {
    setSnapshot({ ...snapshot, busyIds: without(snapshot.busyIds, assignmentId) })
    return { status: 'error', error: failure }
  }

  // Conflict or unknown outcome: lock the item, then reload with a GET. The PATCH is never sent again.
  setSnapshot({
    ...snapshot,
    busyIds: without(snapshot.busyIds, assignmentId),
    lockedIds: [...without(snapshot.lockedIds, assignmentId), assignmentId],
  })
  const reload = await settled(load(ctx), ctx)
  if (reload === 'stale') return { status: 'stale' }
  if (reload === 'error') return { status: 'recovered', outcome: 'unknown', error: failure }
  const present = snapshot.items.some((candidate) => candidate.id === assignmentId)
  return { status: 'recovered', outcome: present ? 'present' : 'gone', error: failure }
}

export function subscribeAccepted(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getAcceptedSnapshot(): AcceptedState {
  return snapshot
}

export function useAcceptedTasks(): AcceptedState {
  return useSyncExternalStore(subscribeAccepted, getAcceptedSnapshot)
}
