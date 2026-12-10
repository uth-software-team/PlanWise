import i18n from 'i18next'
import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'

import {
  GROUP_TASKS_PAGE_SIZE,
  getGroupTask,
  listGroupTasks,
  updateGroupTask,
  type GroupTask,
  type GroupTaskDetail,
  type GroupTaskStatusFilter,
  type GroupTaskUpdateRequest,
} from './api/groupTasksApi'
import type { GroupTasksDetailState, SaveDetailResult, TaskErrorCode } from './groupTasksStore'
import { createScopedStore, type Scope } from './scopedStore'

export type GroupDashboardCard = 'TOTAL' | 'TODO' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'

export const GROUP_DASHBOARD_CARD_LABELS: Record<GroupDashboardCard, string> = {
  get TOTAL() {
    return i18n.t('groupDashboardTasksStore.tongCongViec')
  },
  get TODO() {
    return i18n.t('groupDashboardTasksStore.canLam')
  },
  get IN_PROGRESS() {
    return i18n.t('groupDashboardTasksStore.dangThucHien')
  },
  get COMPLETED() {
    return i18n.t('groupDashboardTasksStore.hoanThanh')
  },
  get CANCELLED() {
    return i18n.t('groupDashboardTasksStore.daHuy')
  },
}

/** Maps a Group Dashboard card to the `GET /v1/groups/{groupId}/tasks` `status` query parameter (omitted for TOTAL). */
export function groupDashboardCardStatus(
  card: GroupDashboardCard,
): GroupTaskStatusFilter | undefined {
  switch (card) {
    case 'TODO':
      return 'TODO'
    case 'IN_PROGRESS':
      return 'IN_PROGRESS'
    case 'COMPLETED':
      return 'COMPLETED'
    case 'CANCELLED':
      return 'CANCELLED'
    case 'TOTAL':
    default:
      return undefined
  }
}

export type GroupDashboardTasksState = {
  card: GroupDashboardCard | null
  status: 'idle' | 'loading' | 'ready' | 'error'
  page: number
  totalPages: number
  totalElements: number
  tasks: GroupTask[]
  errorCode?: TaskErrorCode
  error?: unknown
  detail: GroupTasksDetailState
}

const IDLE: GroupDashboardTasksState = {
  card: null,
  status: 'idle',
  page: 0,
  totalPages: 0,
  totalElements: 0,
  tasks: [],
  detail: { status: 'closed' },
}

const store = createScopedStore<GroupDashboardTasksState, number>(IDLE, IDLE)
let latestList = 0
let latestDetail = 0

function errorCodeOf(error: unknown): TaskErrorCode {
  if (error instanceof ApiError) {
    if (error.code === 'FORBIDDEN' || error.status === 403) return 'FORBIDDEN'
    if (error.code === 'RESOURCE_NOT_FOUND' || error.status === 404) return 'RESOURCE_NOT_FOUND'
  }
  return 'OTHER'
}

async function loadList(ctx: Scope<number>, card: GroupDashboardCard, page: number): Promise<void> {
  const id = ++latestList
  try {
    const result = await listGroupTasks(
      ctx.key,
      page,
      GROUP_TASKS_PAGE_SIZE,
      groupDashboardCardStatus(card),
    )
    const current = store.get()
    if (
      !store.isCurrent(ctx) ||
      id !== latestList ||
      current.card !== card ||
      current.page !== page
    ) {
      return
    }
    if (!result || !Array.isArray(result.content)) throw new Error('Unreadable group task page')
    store.set({
      ...current,
      status: 'ready',
      page: result.page,
      totalPages: result.totalPages,
      totalElements: result.totalElements,
      tasks: result.content,
      errorCode: undefined,
      error: undefined,
    })
  } catch (error) {
    const current = store.get()
    if (
      !store.isCurrent(ctx) ||
      id !== latestList ||
      current.card !== card ||
      current.page !== page
    ) {
      return
    }
    const errorCode = errorCodeOf(error)
    if (errorCode === 'OTHER') {
      store.set({ ...current, status: 'error', errorCode, error })
    } else {
      store.set({
        ...IDLE,
        card,
        status: 'error',
        page,
        errorCode,
        error,
      })
    }
  }
}

async function loadDetail(ctx: Scope<number>, taskId: number): Promise<void> {
  const id = ++latestDetail
  try {
    const task = await getGroupTask(ctx.key, taskId)
    if (!store.isCurrent(ctx) || id !== latestDetail || store.get().detail.status === 'closed') {
      return
    }
    store.set({ ...store.get(), detail: { status: 'ready', taskId, task } })
  } catch (error) {
    if (!store.isCurrent(ctx) || id !== latestDetail || store.get().detail.status === 'closed') {
      return
    }
    const code = errorCodeOf(error)
    if (code === 'OTHER') {
      store.set({ ...store.get(), detail: { status: 'error', taskId, code, error } })
    } else {
      store.set({
        ...IDLE,
        card: store.get().card,
        status: 'error',
        page: store.get().page,
        errorCode: code,
        error,
      })
    }
  }
}

export function openGroupDashboardTasks(groupId: number): () => void {
  return store.open(groupId, () => {
    latestList += 1
    latestDetail += 1
    store.set(IDLE)
  })
}

export function selectGroupDashboardCard(card: GroupDashboardCard): void {
  const ctx = store.scope()
  if (!ctx) return
  const prev = store.get()
  const cardChanged = prev.card !== card
  store.set({
    ...prev,
    card,
    status: 'loading',
    page: 0,
    totalPages: cardChanged ? 0 : prev.totalPages,
    totalElements: cardChanged ? 0 : prev.totalElements,
    tasks: cardChanged ? [] : prev.tasks,
    errorCode: undefined,
    error: undefined,
  })
  void loadList(ctx, card, 0)
}

export function goToGroupDashboardTasksPage(page: number): void {
  const ctx = store.scope()
  const current = store.get()
  if (!ctx || !current.card || !Number.isSafeInteger(page) || page < 0) return
  store.set({
    ...current,
    status: 'loading',
    page,
    errorCode: undefined,
    error: undefined,
  })
  void loadList(ctx, current.card, page)
}

export function reloadGroupDashboardTasks(): void {
  const ctx = store.scope()
  const current = store.get()
  if (!ctx || !current.card) return
  store.set({
    ...current,
    status: 'loading',
    errorCode: undefined,
    error: undefined,
  })
  void loadList(ctx, current.card, current.page)
}

export function closeGroupDashboardTasksPanel(): void {
  latestList += 1
  latestDetail += 1
  store.set(IDLE)
}

export function openDashboardTaskDetail(taskId: number): void {
  const ctx = store.scope()
  if (!ctx) return
  store.set({ ...store.get(), detail: { status: 'loading', taskId } })
  void loadDetail(ctx, taskId)
}

export function reloadDashboardTaskDetail(): void {
  const detail = store.get().detail
  if (detail.status === 'closed') return
  const taskId = detail.status === 'ready' ? detail.task.id : detail.taskId
  openDashboardTaskDetail(taskId)
}

export function closeDashboardTaskDetail(): void {
  latestDetail += 1
  if (store.get().detail.status === 'closed') return
  store.set({ ...store.get(), detail: { status: 'closed' } })
}

export async function fetchLatestDashboardTaskDetail(
  taskId: number,
): Promise<GroupTaskDetail | null> {
  const ctx = store.scope()
  if (!ctx) return null
  const id = ++latestDetail
  try {
    const task = await getGroupTask(ctx.key, taskId)
    if (!store.isCurrent(ctx) || id !== latestDetail) return null
    const current = store.get()
    if (current.detail.status !== 'closed') {
      store.set({ ...current, detail: { status: 'ready', taskId, task } })
    }
    return task
  } catch {
    return null
  }
}

export async function saveDashboardTaskDetail(
  taskId: number,
  body: GroupTaskUpdateRequest,
): Promise<SaveDetailResult> {
  const ctx = store.scope()
  if (!ctx) return { status: 'stale' }
  try {
    const updated = await updateGroupTask(ctx.key, taskId, body)
    if (!store.isCurrent(ctx)) return { status: 'stale' }
    const current = store.get()
    store.set({
      ...current,
      tasks: current.tasks.map((item) => (item.id === updated.id ? updated : item)),
      detail: { status: 'ready', taskId: updated.id, task: updated },
    })
    if (current.card) {
      void loadList(ctx, current.card, current.page)
    }
    return { status: 'ok', task: updated }
  } catch (error) {
    if (!store.isCurrent(ctx)) return { status: 'stale' }
    return { status: 'error', error }
  }
}

export function getGroupDashboardTasksSnapshot(): GroupDashboardTasksState {
  return store.get()
}

export function useGroupDashboardTasks(): GroupDashboardTasksState {
  return useSyncExternalStore(store.subscribe, store.get)
}
