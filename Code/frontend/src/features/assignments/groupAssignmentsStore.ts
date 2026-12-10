import { useSyncExternalStore } from 'react'

import { isLeaderOf } from '@/features/groups/api/groupsApi'
import {
  getGroupDetailSnapshot,
  reloadGroup,
  subscribeGroupDetail,
  type GroupDetailState,
} from '@/features/groups/groupDetailStore'
import { reloadGroupTasks } from '@/features/groups/groupTasksStore'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import { refreshAccepted } from './acceptedTasksStore'
import {
  cancelAssignedTask as postCancelTask,
  createGroupTaskAssignment,
  isConfirmedAssignment,
  isValidAssignmentId,
  isValidTaskVersion,
  listGroupAssignments,
  normalizeReason,
  reassignGroupTask,
  reopenAssignmentTask as postReopenTask,
  reopenGroupTask as postReopenGroupTask,
  revokeAssignment as postRevoke,
  type Assignment,
  type NewGroupTask,
} from './api/assignmentsApi'

/**
 * LEADER's assignment list of the open group (FE-AS-01). Same rules as the group detail store: a response is
 * applied only while the context it was sent in is current (same token, same open group, same epoch). The epoch
 * changes on open, on a token change, on close and when the LEADER's access is lost, so late results of another
 * page, group, account or role change nothing.
 *
 * Access loss locks the store: no list GET, create or revoke is sent until a fresh group result (a group GET
 * that finished after the loss) shows the signed-in user as the ACTIVE LEADER again. Then the list is reloaded.
 */
export type AssignmentListState = {
  /**
   * `forbidden`: the LEADER's access was lost (403/404 of the list or a write); `items` is empty and the store is
   * locked until the group says the user is the ACTIVE LEADER again.
   * `error`: the last GET failed; `items` keeps the last good list.
   */
  status: 'idle' | 'loading' | 'ready' | 'error' | 'forbidden'
  items: Assignment[]
  error?: unknown
}

export type AssignmentsSnapshot = {
  list: AssignmentListState
  /** A create or revoke (and, for revoke, the reload that follows it) is in flight; further writes answer `busy`. */
  pendingWrite: boolean
  /** A list GET is in flight. A new create is not sent meanwhile (the user should see the list first). */
  listPending: boolean
}

/**
 * - `created`: the POST returned a valid assignment id. It is reported at once; `listRefresh` resolves later with
 *   the outcome of the separate list reload (`error`/`lost` = the list could not be refreshed).
 * - `unconfirmed`: the outcome is unknown (network failure, 5xx, unreadable or invalid success response). Nothing
 *   was resent and no reload was started; the caller keeps the form and offers `refreshAssignments` (GET only).
 * - `error`: a definite failure; for 403/404/409 the list was reloaded (403 also clears it and locks the store).
 * - `locked`: the LEADER's access was lost and no fresh group result confirmed it yet; nothing was sent.
 * - `busy`: another write, or a list GET, is in flight; nothing was sent.
 * - `stale`: the page, group, account or role changed meanwhile; the result was dropped.
 */
export type CreateResult =
  | { status: 'created'; listRefresh: Promise<RefreshResult> }
  | { status: 'unconfirmed' }
  | { status: 'error'; error: unknown; accessLost: boolean }
  | { status: 'locked' }
  | { status: 'busy' }
  | { status: 'stale' }

export type RevokeFailure =
  | 'forbidden'
  | 'group-missing'
  | 'assignment-missing'
  | 'task-missing'
  | 'stale-version'
  | 'conflict'
  | 'other'

export type RevokeResult =
  | { status: 'ok'; listRefreshed: boolean; accessLost: boolean }
  | { status: 'invalid' }
  | { status: 'error'; error: unknown; kind: RevokeFailure }
  | { status: 'locked' }
  | { status: 'busy' }
  | { status: 'stale' }

export type LifecycleFailure = RevokeFailure
export type LifecycleResult = RevokeResult

export type RefreshResult = 'ok' | 'error' | 'lost' | 'locked' | 'busy' | 'stale'

type Context = { token: string | null; groupId: number; epoch: number }

type LoadResult =
  | { kind: 'ok'; items: Assignment[] }
  | { kind: 'error'; error: unknown }
  | { kind: 'lost'; error: unknown }
  | { kind: 'stale' }

const IDLE: AssignmentsSnapshot = {
  list: { status: 'idle', items: [] },
  pendingWrite: false,
  listPending: false,
}

let openGroupId: number | null = null
let myUserId: number | undefined
let boundToken: string | null = null
let epoch = 0
let latest = 0
let snapshot: AssignmentsSnapshot = IDLE
const listeners = new Set<() => void>()
let unsubscribeToken: (() => void) | null = null
let unsubscribeGroup: (() => void) | null = null

// Access-loss lock. `lockDetail` is the group state seen when the lock started (or when the last recheck was
// requested): any other `ready` group state is a fresh result, because a group reload drops older group GETs.
let locked = false
let recheckPending = false
let lockDetail: GroupDetailState | null = null

function setSnapshot(next: AssignmentsSnapshot): void {
  snapshot = next
  listeners.forEach((listener) => listener())
}

function currentContext(groupId: number): Context {
  return { token: getToken(), groupId, epoch }
}

function isCurrent(ctx: Context): boolean {
  return getToken() === ctx.token && openGroupId === ctx.groupId && epoch === ctx.epoch
}

function releaseWrite(ctx: Context): void {
  if (isCurrent(ctx) && snapshot.pendingWrite) setSnapshot({ ...snapshot, pendingWrite: false })
}

/**
 * The LEADER's access is gone. Order matters: first invalidate every pending result (new epoch, newer GET counter)
 * and lock, then clear the protected list, and only then ask the group store to refresh the permissions.
 * `recheck: false` locks without asking again (used when a 403 follows a recheck that said "LEADER", so a backend
 * that disagrees with itself cannot start a request loop; the user's refresh button asks again).
 */
function loseAccess(ctx: Context, recheck: boolean): void {
  if (!isCurrent(ctx)) return
  epoch += 1
  latest += 1
  locked = true
  lockDetail = getGroupDetailSnapshot().detail
  setSnapshot({ list: { status: 'forbidden', items: [] }, pendingWrite: false, listPending: false })
  recheckPending = recheck
  if (recheck) reloadGroup()
}

/** A group result arrived while locked: unlock and reload the list only if it shows the user as ACTIVE LEADER. */
function onGroupChange(): void {
  if (!locked || openGroupId === null) return
  const detail = getGroupDetailSnapshot().detail
  if (detail === lockDetail) return
  recheckPending = false
  lockDetail = detail
  // The fresh result must be for the open group: leading some other group confirms nothing here.
  if (detail.status !== 'ready' || detail.group.id !== openGroupId) return
  if (!isLeaderOf(detail.group, myUserId)) return
  locked = false
  lockDetail = null
  setSnapshot({ list: { status: 'loading', items: [] }, pendingWrite: false, listPending: false })
  void load(currentContext(openGroupId), true)
}

function isLostAccess(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 404)
}

/** GET for `ctx`; applied only if `ctx` is still current and no newer GET was started meanwhile. */
async function load(ctx: Context, afterRecheck = false): Promise<LoadResult> {
  if (locked) return { kind: 'stale' }
  const id = ++latest
  setSnapshot({ ...snapshot, listPending: true })
  try {
    const items = await listGroupAssignments(ctx.groupId)
    if (!isCurrent(ctx) || id !== latest) return { kind: 'stale' }
    if (!Array.isArray(items)) throw new Error('Unreadable assignment list')
    setSnapshot({ ...snapshot, list: { status: 'ready', items }, listPending: false })
    return { kind: 'ok', items }
  } catch (error) {
    if (!isCurrent(ctx) || id !== latest) return { kind: 'stale' }
    if (isLostAccess(error)) {
      loseAccess(ctx, !afterRecheck)
      return { kind: 'lost', error }
    }
    setSnapshot({
      ...snapshot,
      list: { status: 'error', items: snapshot.list.items, error },
      listPending: false,
    })
    return { kind: 'error', error }
  }
}

/** New epoch: drops every in-flight result, clears the list and loads it again for the current token. */
function reset(): void {
  epoch += 1
  boundToken = getToken()
  locked = false
  recheckPending = false
  lockDetail = null
  const groupId = openGroupId
  if (groupId === null || !boundToken) {
    setSnapshot(IDLE)
    return
  }
  setSnapshot({ list: { status: 'loading', items: [] }, pendingWrite: false, listPending: false })
  void load(currentContext(groupId))
}

function onTokenChange(): void {
  if (openGroupId !== null && getToken() !== boundToken) reset()
}

/**
 * Opens the list of `groupId` for the signed-in user `userId` (panel mount). Returns the function that closes it
 * (panel unmount).
 */
export function openAssignments(groupId: number, userId: number): () => void {
  openGroupId = groupId
  myUserId = userId
  if (!unsubscribeToken) unsubscribeToken = subscribeToken(onTokenChange)
  if (!unsubscribeGroup) unsubscribeGroup = subscribeGroupDetail(onGroupChange)
  reset()
  return closeAssignments
}

/** Panel unmount (also when the LEADER role is gone): invalidates every in-flight request of the panel. */
export function closeAssignments(): void {
  openGroupId = null
  myUserId = undefined
  epoch += 1
  locked = false
  recheckPending = false
  lockDetail = null
  if (unsubscribeToken) {
    unsubscribeToken()
    unsubscribeToken = null
  }
  if (unsubscribeGroup) {
    unsubscribeGroup()
    unsubscribeGroup = null
  }
  setSnapshot(IDLE)
}

/**
 * Reloads the list: GET only, never a write. It answers `busy` while a write is in flight, so a refresh cannot
 * overtake the reload of that write. While locked it sends no assignment request: it only asks the group store for
 * a fresh result (once at a time) and answers `locked`.
 */
export async function refreshAssignments(): Promise<RefreshResult> {
  const groupId = openGroupId
  if (groupId === null) return 'stale'
  if (locked) {
    if (!recheckPending) {
      recheckPending = true
      lockDetail = getGroupDetailSnapshot().detail
      reloadGroup()
    }
    return 'locked'
  }
  if (snapshot.pendingWrite) return 'busy'
  const ctx = currentContext(groupId)
  if (snapshot.list.status !== 'ready') {
    setSnapshot({ ...snapshot, list: { status: 'loading', items: snapshot.list.items } })
  }
  const result = await load(ctx)
  return result.kind === 'ok' ? 'ok' : result.kind
}

function syncRelatedViews(): void {
  reloadGroupTasks()
  void refreshAccepted()
}

async function runCreateOrReassign(
  groupId: number | null,
  post: () => Promise<Assignment>,
): Promise<CreateResult> {
  if (snapshot.pendingWrite) return { status: 'busy' }
  if (locked) return { status: 'locked' }
  if (groupId === null) return { status: 'stale' }
  if (snapshot.listPending) return { status: 'busy' }

  const ctx = currentContext(groupId)
  setSnapshot({ ...snapshot, pendingWrite: true })
  let confirmed = false
  let failure: unknown = null
  try {
    const response = await post()
    confirmed = isConfirmedAssignment(response)
  } catch (error) {
    failure = error
  }

  if (!isCurrent(ctx)) return { status: 'stale' }

  if (confirmed) {
    releaseWrite(ctx)
    syncRelatedViews()
    const listRefresh = load(ctx).then((reload): RefreshResult => reload.kind)
    return { status: 'created', listRefresh }
  }

  if (!(failure instanceof ApiError) || failure.status >= 500) {
    releaseWrite(ctx)
    return { status: 'unconfirmed' }
  }

  if (failure.status === 403) {
    loseAccess(ctx, true)
    return { status: 'error', error: failure, accessLost: true }
  }
  if (failure.status === 404 || failure.status === 409) {
    const reload = await load(ctx)
    if (reload.kind === 'stale') return { status: 'stale' }
    releaseWrite(ctx)
    syncRelatedViews()
    return { status: 'error', error: failure, accessLost: reload.kind === 'lost' }
  }
  releaseWrite(ctx)
  return { status: 'error', error: failure, accessLost: false }
}

/**
 * Creates a group task and assigns it to `assigneeUserId` with ONE `POST /assignments` (`newTask.groupId` must be
 * the open group). Success needs a response with a positive safe integer id and is reported as soon as the POST
 * returns; the list reloads separately (`listRefresh`). Every network failure, 5xx or unreadable or invalid success
 * response is `unconfirmed`: the POST is never repeated here, and a refresh sends only GETs.
 */
export function createAssignment(
  assigneeUserId: number,
  newTask: NewGroupTask,
): Promise<CreateResult> {
  const groupId = openGroupId
  // `newTask.groupId` is the loaded group's id; a task for any group but the open one is never sent.
  const validGroupId = groupId !== null && newTask.groupId === groupId ? groupId : null
  return runCreateOrReassign(validGroupId, () =>
    createGroupTaskAssignment({ assigneeUserId, newTask }),
  )
}

/** Reassigns an existing `taskId` to `assigneeUserId` with ONE `POST /assignments` (optionally with `remainingMinutes`). */
export function reassignAssignment(
  assigneeUserId: number,
  taskId: number,
  remainingMinutes?: number,
): Promise<CreateResult> {
  if (!isValidAssignmentId(assigneeUserId) || !isValidAssignmentId(taskId)) {
    return Promise.resolve({ status: 'stale' })
  }
  return runCreateOrReassign(openGroupId, () =>
    reassignGroupTask(assigneeUserId, taskId, remainingMinutes),
  )
}

async function runLifecycleWrite(
  targetId: number,
  targetKind: 'assignment' | 'task',
  post: () => Promise<unknown>,
): Promise<LifecycleResult> {
  if (snapshot.pendingWrite) return { status: 'busy' }
  if (locked) return { status: 'locked' }
  const groupId = openGroupId
  if (groupId === null) return { status: 'stale' }

  const ctx = currentContext(groupId)
  setSnapshot({ ...snapshot, pendingWrite: true })
  let failure: unknown = null
  try {
    await post()
  } catch (error) {
    failure = error
  }

  if (!isCurrent(ctx)) return { status: 'stale' }

  if (failure === null) {
    const reload = await load(ctx)
    if (reload.kind === 'stale') return { status: 'stale' }
    releaseWrite(ctx)
    syncRelatedViews()
    return {
      status: 'ok',
      listRefreshed: reload.kind === 'ok',
      accessLost: reload.kind === 'lost',
    }
  }

  if (!(failure instanceof ApiError)) {
    releaseWrite(ctx)
    return { status: 'error', error: failure, kind: 'other' }
  }
  if (failure.status === 403) {
    loseAccess(ctx, true)
    return { status: 'error', error: failure, kind: 'forbidden' }
  }
  if (failure.status === 404 || failure.status === 409) {
    const reload = await load(ctx)
    if (reload.kind === 'stale') return { status: 'stale' }
    releaseWrite(ctx)
    syncRelatedViews()
    if (failure.status === 409) {
      const kind = failure.code === 'STALE_VERSION' ? 'stale-version' : 'conflict'
      return { status: 'error', error: failure, kind }
    }
    if (reload.kind === 'lost') {
      const gone = reload.error instanceof ApiError && reload.error.status === 404
      return { status: 'error', error: failure, kind: gone ? 'group-missing' : 'forbidden' }
    }
    if (reload.kind === 'ok') {
      const present =
        targetKind === 'assignment'
          ? reload.items.some((item) => item.id === targetId)
          : reload.items.some((item) => item.task?.taskId === targetId)
      if (!present) {
        return {
          status: 'error',
          error: failure,
          kind: targetKind === 'assignment' ? 'assignment-missing' : 'task-missing',
        }
      }
    }
    return { status: 'error', error: failure, kind: 'other' }
  }
  releaseWrite(ctx)
  return { status: 'error', error: failure, kind: 'other' }
}

/**
 * LEADER revokes one assignment by its id (PENDING or ACCEPTED rows) with a non-blank `reason`.
 * A 404 does not say whether the group or the assignment is gone, so the list is reloaded.
 */
export async function revokeAssignment(
  assignmentId: number,
  rawReason: string,
): Promise<RevokeResult> {
  const reason = normalizeReason(rawReason)
  if (!isValidAssignmentId(assignmentId) || reason === null) return { status: 'invalid' }
  return runLifecycleWrite(assignmentId, 'assignment', () => postRevoke(assignmentId, reason))
}

/** LEADER reopens a completed assignment by its id with a non-blank `reason` and the task's `taskVersion`. */
export async function reopenAssignment(
  assignmentId: number,
  rawReason: string,
  taskVersion: number,
): Promise<LifecycleResult> {
  const reason = normalizeReason(rawReason)
  if (!isValidAssignmentId(assignmentId) || reason === null || !isValidTaskVersion(taskVersion)) {
    return { status: 'invalid' }
  }
  return runLifecycleWrite(assignmentId, 'assignment', () =>
    postReopenTask(assignmentId, reason, taskVersion),
  )
}

/** LEADER cancels an assigned task by `taskId` with a non-blank `reason` and the task's `taskVersion`. */
export async function cancelTask(
  taskId: number,
  rawReason: string,
  taskVersion: number,
): Promise<LifecycleResult> {
  const reason = normalizeReason(rawReason)
  if (!isValidAssignmentId(taskId) || reason === null || !isValidTaskVersion(taskVersion)) {
    return { status: 'invalid' }
  }
  return runLifecycleWrite(taskId, 'task', () => postCancelTask(taskId, reason, taskVersion))
}

/** Audit TGE-04: LEADER reopens a COMPLETED task without an assignment in effect, by `taskId`. */
export async function reopenTask(
  taskId: number,
  rawReason: string,
  taskVersion: number,
): Promise<LifecycleResult> {
  const reason = normalizeReason(rawReason)
  if (!isValidAssignmentId(taskId) || reason === null || !isValidTaskVersion(taskVersion)) {
    return { status: 'invalid' }
  }
  return runLifecycleWrite(taskId, 'task', () => postReopenGroupTask(taskId, reason, taskVersion))
}

export function subscribeAssignments(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getAssignmentsSnapshot(): AssignmentsSnapshot {
  return snapshot
}

export function useGroupAssignments(): AssignmentsSnapshot {
  return useSyncExternalStore(subscribeAssignments, getAssignmentsSnapshot)
}
