import { apiRequest } from '@/lib/apiClient'

export interface DashboardSummary {
  total: number
  completed: number
  inProgress: number
  overdue: number
  dueSoon: number
}

type RawDashboardSummary = Partial<Record<keyof DashboardSummary, unknown>>

function toSafeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0
}

export async function getDashboardSummary(): Promise<DashboardSummary> {
  const raw = await apiRequest<RawDashboardSummary>('/dashboard/summary')
  return {
    total: toSafeCount(raw?.total),
    completed: toSafeCount(raw?.completed),
    inProgress: toSafeCount(raw?.inProgress),
    overdue: toSafeCount(raw?.overdue),
    dueSoon: toSafeCount(raw?.dueSoon),
  }
}
