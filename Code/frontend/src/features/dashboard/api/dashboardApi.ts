import i18n from 'i18next'
import type { components, operations } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'

export interface DashboardSummary {
  total: number
  completed: number
  inProgress: number
  overdue: number
  dueSoon: number
}

export type RawDashboardSummary = components['schemas']['DashboardSummaryResponse']
export type DashboardMetric = operations['getTasks']['parameters']['query']['metric']
export type DashboardTaskItem = components['schemas']['DashboardTaskItemResponse']
export type DashboardTaskPage = components['schemas']['PageResponseDashboardTaskItemResponse']

export const DASHBOARD_TASKS_PAGE_SIZE = 20

export const DASHBOARD_METRICS: readonly DashboardMetric[] = [
  'TOTAL',
  'COMPLETED',
  'IN_PROGRESS',
  'DUE_SOON',
  'OVERDUE',
]

export const DASHBOARD_METRIC_LABELS: Record<DashboardMetric, string> = {
  get TOTAL() {
    return i18n.t('dashboardApi.tongCongViec')
  },
  get COMPLETED() {
    return i18n.t('dashboardApi.daHoanThanh')
  },
  get IN_PROGRESS() {
    return i18n.t('dashboardApi.dangThucHien')
  },
  get DUE_SOON() {
    return i18n.t('dashboardApi.sapDenHan24h')
  },
  get OVERDUE() {
    return i18n.t('dashboardApi.quaHan')
  },
}

export function isDashboardMetric(value: unknown): value is DashboardMetric {
  return (DASHBOARD_METRICS as readonly unknown[]).includes(value)
}

function isPositiveSafeId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function toSafeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0
}

export function normalizeDashboardSummary(
  raw: RawDashboardSummary | null | undefined,
): DashboardSummary {
  return {
    total: toSafeCount(raw?.total),
    completed: toSafeCount(raw?.completed),
    inProgress: toSafeCount(raw?.inProgress),
    overdue: toSafeCount(raw?.overdue),
    dueSoon: toSafeCount(raw?.dueSoon),
  }
}

export async function getDashboardSummary(): Promise<DashboardSummary> {
  const raw = await apiRequest<RawDashboardSummary>('/dashboard/summary')
  return normalizeDashboardSummary(raw)
}

export function getDashboardTasks(
  metric: DashboardMetric,
  page = 0,
  size = DASHBOARD_TASKS_PAGE_SIZE,
): Promise<DashboardTaskPage> {
  return apiRequest<DashboardTaskPage>(
    `/dashboard/tasks?metric=${metric}&page=${page}&size=${size}`,
  )
}

/**
 * Resolves the authorized detail destination for a dashboard task row:
 * - `groupId == null` -> `/tasks?taskId={taskId}` (personal task detail flow)
 * - `groupId != null` -> `/groups/{groupId}?taskId={taskId}` (group task detail flow)
 */
export function dashboardTaskDestination(
  item: Pick<DashboardTaskItem, 'taskId' | 'groupId'>,
): string | null {
  if (!isPositiveSafeId(item.taskId)) return null
  if (item.groupId === null || item.groupId === undefined) {
    return `/tasks?taskId=${item.taskId}`
  }
  if (!isPositiveSafeId(item.groupId)) return null
  return `/groups/${item.groupId}?taskId=${item.taskId}`
}
