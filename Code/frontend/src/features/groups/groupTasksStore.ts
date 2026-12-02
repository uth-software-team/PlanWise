import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import {
  getGroupTask,
  listGroupTasks,
  updateGroupTask,
  type GroupTask,
  type GroupTaskDetail,
  type GroupTaskUpdateRequest,
} from './api/groupTasksApi'

/**
 * Group tasks of the open group (WP-2b + WP-5), with the rules of the group detail store (B2): each request
 * carries `{token, groupId, epoch}` and is applied only while that context is current. The epoch changes on open,
 * on a token change and on close, so a late list, detail, or update response of another group or account changes
 * nothing. The list and the detail also carry counters, so only the newest GET of each is applied.
 */
export type TaskErrorCode = 'FORBIDDEN' | 'RESOURCE_NOT_FOUND' | 'OTHER'

export type GroupTasksDetailState =
  | { status: 'closed' }
  | { status: 'loading'; taskId: number }
  | { status: 'ready'; taskId: number; task: GroupTaskDetail }
  | { status: 'error'; taskId: number; code: TaskErrorCode; error: unknown }

export type GroupTasksState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  page: number
  totalPages: number
  totalElements: number
  tasks: GroupTask[]
  /** FORBIDDEN/RESOURCE_NOT_FOUND: no data is kept; OTHER: keeps the last page. */
  errorCode?: TaskErrorCode
  error?: unknown
  detail: GroupTasksDetailState
}

export type SaveDetailResult =
  | { status: 'ok'; task: GroupTaskDetail }
  | { status: 'stale-version'; error: unknown }
  | { status: 'error'; error: unknown }
  | { status: 'stale' }

type Context = { token: string | null; groupId: number; epoch: number }

const IDLE: GroupTasksState = {
  status: 'idle',
  page: 0,
  totalPages: 0,
  totalElements: 0,
  tasks: [],
  detail: { status: 'closed' },
}

let openGroupId: number | null = null
let boundToken: string | null = null
let epoch = 0
let latestList = 0
let latestDetail = 0
let state: GroupTasksState = IDLE
const listeners = new Set<() => void>()
let unsubscribeToken: (() => void) | null = null

function setState(next: GroupTasksState): void {
  state = next
  listeners.forEach((listener) => listener())
}

function currentContext(groupId: number): Context {
  return { token: getToken(), groupId, epoch }
}

function isCurrent(ctx: Context): boolean {
  return getToken() === ctx.token && openGroupId === ctx.groupId && epoch === ctx.epoch
}

function errorCodeOf(error: unknown): TaskErrorCode {
  if (error instanceof ApiError) {
    if (error.code === 'FORBIDDEN' || error.status === 403) return 'FORBIDDEN'
    if (error.code === 'RESOURCE_NOT_FOUND' || error.status === 404) return 'RESOURCE_NOT_FOUND'
  }
  return 'OTHER'
}

/** GET of `page` for `ctx`; applied only if `ctx` is current and no newer list GET was started meanwhile. */
async function loadList(ctx: Context, page: number, allowBackStep = true): Promise<void> {
  const id = ++latestList
  try {
    const result = await listGroupTasks(ctx.groupId, page)
    if (!isCurrent(ctx) || id !== latestList) return
    if (!result || !Array.isArray(result.content)) throw new Error('Unreadable group task page')
    // The page vanished (tasks were removed meanwhile): show the last page instead of an empty one.
    if (result.content.length === 0 && page > 0 && result.totalPages > 0 && allowBackStep) {
      await loadList(ctx, result.totalPages - 1, false)
      return
    }
    setState({
      ...state,
      status: 'ready',
      page: result.page,
      totalPages: result.totalPages,
      totalElements: result.totalElements,
      tasks: result.content,
      errorCode: undefined,
      error: undefined,
    })
  } catch (error) {
    if (!isCurrent(ctx) || id !== latestList) return
    const errorCode = errorCodeOf(error)
    if (errorCode === 'OTHER') {
      setState({ ...state, status: 'error', errorCode, error })
    } else {
      // 403/404: nothing of the group stays on screen, including an open detail.
      setState({ ...IDLE, status: 'error', page, errorCode, error })
    }
  }
}

async function loadDetail(ctx: Context, taskId: number): Promise<void> {
  const id = ++latestDetail
  try {
    const task = await getGroupTask(ctx.groupId, taskId)
    if (!isCurrent(ctx) || id !== latestDetail) return
    if (!task || typeof task.id !== 'number') throw new Error('Unreadable group task')
    setState({ ...state, detail: { status: 'ready', taskId, task } })
  } catch (error) {
    if (!isCurrent(ctx) || id !== latestDetail) return
    setState({
      ...state,
      detail: { status: 'error', taskId, code: errorCodeOf(error), error },
    })
  }
}

/** New epoch: drops every in-flight result, clears the data and loads page 0 for the current token. */
function reset(): void {
  epoch += 1
  latestList += 1
  latestDetail += 1
  boundToken = getToken()
  const groupId = openGroupId
  if (groupId === null || !boundToken) {
    setState(IDLE)
    return
  }
  setState({ ...IDLE, status: 'loading' })
  void loadList(currentContext(groupId), 0)
}

function onTokenChange(): void {
  if (openGroupId !== null && getToken() !== boundToken) reset()
}

/** Opens the tasks of `groupId` (panel mount or group change). Returns the function that closes them. */
export function openGroupTasks(groupId: number): () => void {
  openGroupId = groupId
  if (!unsubscribeToken) unsubscribeToken = subscribeToken(onTokenChange)
  reset()
  return closeGroupTasks
}

/** Panel unmount: invalidates every in-flight request of the panel. */
export function closeGroupTasks(): void {
  openGroupId = null
  epoch += 1
  latestList += 1
  latestDetail += 1
  if (unsubscribeToken) {
    unsubscribeToken()
    unsubscribeToken = null
  }
  setState(IDLE)
}

/** Shows `page` (0-based); the list is cleared until it loads, so rows of two pages never mix. */
export function goToTasksPage(page: number): void {
  const groupId = openGroupId
  if (groupId === null || page < 0) return
  setState({ ...state, status: 'loading', page, tasks: [], errorCode: undefined, error: undefined })
  void loadList(currentContext(groupId), page)
}

/** Retry / reload of the shown page; keeps the shown rows until the response arrives. */
export function reloadGroupTasks(): void {
  const groupId = openGroupId
  if (groupId === null) return
  setState({ ...state, status: 'loading', errorCode: undefined, error: undefined })
  void loadList(currentContext(groupId), state.page)
}

/** Opens the detail dialog of `taskId` of the open group and loads it. */
export function openTaskDetail(taskId: number): void {
  const groupId = openGroupId
  if (groupId === null) return
  setState({ ...state, detail: { status: 'loading', taskId } })
  void loadDetail(currentContext(groupId), taskId)
}

/** Retry of the detail currently shown (error state). */
export function reloadTaskDetail(): void {
  const groupId = openGroupId
  if (groupId === null || state.detail.status === 'closed') return
  const taskId = state.detail.taskId
  setState({ ...state, detail: { status: 'loading', taskId } })
  void loadDetail(currentContext(groupId), taskId)
}

/** Fetches the latest detail of `taskId` without wiping the caller's edit draft (for STALE_VERSION compare). */
export async function fetchLatestTaskDetail(taskId: number): Promise<GroupTaskDetail | null> {
  const groupId = openGroupId
  if (groupId === null) return null
  const ctx = currentContext(groupId)
  const id = ++latestDetail
  const latest = await getGroupTask(ctx.groupId, taskId)
  if (!isCurrent(ctx) || id !== latestDetail) return null
  setState({
    ...state,
    tasks: state.tasks.map((item) => (item.id === latest.id ? latest : item)),
    detail: { status: 'ready', taskId, task: latest },
  })
  return latest
}

/**
 * LEADER updates `taskId` via `PUT /groups/{groupId}/tasks/{taskId}`.
 * On `STALE_VERSION`, returns `{ status: 'stale-version' }` without overwriting the open detail so the dialog
 * can keep the user's draft and let them load & compare the latest server version.
 */
export async function saveTaskDetail(
  taskId: number,
  body: GroupTaskUpdateRequest,
): Promise<SaveDetailResult> {
  const groupId = openGroupId
  if (groupId === null) return { status: 'stale' }
  const ctx = currentContext(groupId)
  try {
    const updated = await updateGroupTask(ctx.groupId, taskId, body)
    if (!isCurrent(ctx)) return { status: 'stale' }
    latestDetail += 1
    setState({
      ...state,
      tasks: state.tasks.map((item) => (item.id === updated.id ? updated : item)),
      detail: { status: 'ready', taskId, task: updated },
    })
    void loadList(ctx, state.page)
    return { status: 'ok', task: updated }
  } catch (error) {
    if (!isCurrent(ctx)) return { status: 'stale' }
    if (error instanceof ApiError && error.code === 'STALE_VERSION') {
      return { status: 'stale-version', error }
    }
    return { status: 'error', error }
  }
}

/** Closes the dialog; a detail response still in flight is dropped. */
export function closeTaskDetail(): void {
  latestDetail += 1
  setState({ ...state, detail: { status: 'closed' } })
}

export function subscribeGroupTasks(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getGroupTasksSnapshot(): GroupTasksState {
  return state
}

export function useGroupTasks(): GroupTasksState {
  return useSyncExternalStore(subscribeGroupTasks, getGroupTasksSnapshot)
}
