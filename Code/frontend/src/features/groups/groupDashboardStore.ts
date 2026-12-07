import i18n from 'i18next'
import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'

import { getGroupDashboard, type GroupDashboard } from './api/groupsApi'
import { createScopedStore, type Scope } from './scopedStore'

export type NormalizedCompletedByItem = {
  userId: number
  completedTasks: number
}

export type NormalizedWorkloadItem = {
  assigneeUserId: number
  pendingAssignments: number
  acceptedAssignments: number
}

export type NormalizedGroupDashboard = {
  groupId: number | null
  totalTasks: number
  todo: number
  inProgress: number
  completed: number
  cancelled: number
  completionDenominator: number
  completionRate: number | null
  workloads: NormalizedWorkloadItem[]
  completedBy: NormalizedCompletedByItem[]
  completedByFormerMembers: number
  completedUnattributed: number
}

export type GroupDashboardErrorCode = 'FORBIDDEN' | 'RESOURCE_NOT_FOUND' | 'OTHER'

export type GroupDashboardState =
  | { status: 'idle' }
  | { status: 'loading'; data?: NormalizedGroupDashboard }
  | {
      status: 'error'
      code: GroupDashboardErrorCode
      error: unknown
      data?: NormalizedGroupDashboard
    }
  | { status: 'ready'; data: NormalizedGroupDashboard }

export function emptyCompletionRateLabel(): string {
  return i18n.t('groupDashboardStore.emptyRate')
}

const IDLE: GroupDashboardState = { status: 'idle' }
const LOADING: GroupDashboardState = { status: 'loading' }

const store = createScopedStore<GroupDashboardState, number>(IDLE, LOADING)
let latestGet = 0

function toSafeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0
}

function toSafeId(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

export function normalizeGroupDashboard(
  raw: GroupDashboard | null | undefined,
): NormalizedGroupDashboard {
  const completedBy: NormalizedCompletedByItem[] = []
  for (const item of raw?.completedBy ?? []) {
    const userId = toSafeId(item?.userId)
    if (userId !== null) {
      completedBy.push({ userId, completedTasks: toSafeCount(item?.completedTasks) })
    }
  }

  const workloads: NormalizedWorkloadItem[] = []
  for (const item of raw?.workloads ?? []) {
    const assigneeUserId = toSafeId(item?.assigneeUserId)
    if (assigneeUserId !== null) {
      workloads.push({
        assigneeUserId,
        pendingAssignments: toSafeCount(item?.pendingAssignments),
        acceptedAssignments: toSafeCount(item?.acceptedAssignments),
      })
    }
  }

  const rate =
    typeof raw?.completionRate === 'number' && Number.isFinite(raw.completionRate)
      ? raw.completionRate
      : null

  return {
    groupId: toSafeId(raw?.groupId),
    totalTasks: toSafeCount(raw?.totalTasks),
    todo: toSafeCount(raw?.todo),
    inProgress: toSafeCount(raw?.inProgress),
    completed: toSafeCount(raw?.completed),
    cancelled: toSafeCount(raw?.cancelled),
    completionDenominator: toSafeCount(raw?.completionDenominator),
    completionRate: rate,
    workloads,
    completedBy,
    completedByFormerMembers: toSafeCount(raw?.completedByFormerMembers),
    completedUnattributed: toSafeCount(raw?.completedUnattributed),
  }
}

export function formatGroupCompletionRate(rate: number | null): string {
  if (rate === null) return emptyCompletionRateLabel()
  const percent = Math.max(0, Math.min(100, Math.round(rate * 100)))
  return `${percent}%`
}

function errorCodeOf(error: unknown): GroupDashboardErrorCode {
  if (error instanceof ApiError) {
    if (error.status === 403 || error.code === 'FORBIDDEN') return 'FORBIDDEN'
    if (error.status === 404 || error.code === 'RESOURCE_NOT_FOUND') return 'RESOURCE_NOT_FOUND'
  }
  return 'OTHER'
}

async function load(ctx: Scope<number>): Promise<void> {
  const id = ++latestGet
  try {
    const raw = await getGroupDashboard(ctx.key)
    if (!store.isCurrent(ctx) || id !== latestGet) return
    store.set({ status: 'ready', data: normalizeGroupDashboard(raw) })
  } catch (error) {
    if (!store.isCurrent(ctx) || id !== latestGet) return
    const code = errorCodeOf(error)
    const prev = store.get()
    const lastData = code === 'OTHER' && 'data' in prev ? prev.data : undefined
    store.set({ status: 'error', code, error, data: lastData })
  }
}

export function openGroupDashboard(groupId: number): () => void {
  return store.open(groupId, (ctx) => {
    void load(ctx)
  })
}

export function reloadGroupDashboard(): void {
  const ctx = store.scope()
  if (!ctx) return
  const prev = store.get()
  const lastData = 'data' in prev ? prev.data : undefined
  store.set({ status: 'loading', data: lastData })
  void load(ctx)
}

export function getGroupDashboardSnapshot(): GroupDashboardState {
  return store.get()
}

export function useGroupDashboard(): GroupDashboardState {
  return useSyncExternalStore(store.subscribe, store.get)
}
