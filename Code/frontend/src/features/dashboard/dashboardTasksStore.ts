import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import {
  DASHBOARD_TASKS_PAGE_SIZE,
  getDashboardTasks,
  type DashboardMetric,
  type DashboardTaskItem,
  type DashboardTaskPage,
} from './api/dashboardApi'

export type DashboardTasksErrorCode = 'FORBIDDEN' | 'RESOURCE_NOT_FOUND' | 'OTHER'

export type DashboardTasksState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  metric: DashboardMetric | null
  items: DashboardTaskItem[]
  page: number
  size: number
  totalPages: number
  totalElements: number
  errorCode?: DashboardTasksErrorCode
  error?: unknown
}

const IDLE: DashboardTasksState = {
  status: 'idle',
  metric: null,
  items: [],
  page: 0,
  size: DASHBOARD_TASKS_PAGE_SIZE,
  totalPages: 0,
  totalElements: 0,
}

type Context = { token: string; epoch: number; metric: DashboardMetric; page: number }

let started = false
let boundToken: string | null = null
let epoch = 0
let latestGet = 0
let snapshot: DashboardTasksState = IDLE
let unsubscribeToken: (() => void) | null = null
const listeners = new Set<() => void>()

function setSnapshot(next: DashboardTasksState): void {
  snapshot = next
  listeners.forEach((listener) => listener())
}

function isCurrent(ctx: Context): boolean {
  return (
    started &&
    getToken() === ctx.token &&
    epoch === ctx.epoch &&
    snapshot.metric === ctx.metric &&
    snapshot.page === ctx.page
  )
}

function errorCodeOf(error: unknown): DashboardTasksErrorCode {
  if (error instanceof ApiError) {
    if (error.status === 403 || error.code === 'FORBIDDEN') return 'FORBIDDEN'
    if (error.status === 404 || error.code === 'RESOURCE_NOT_FOUND') return 'RESOURCE_NOT_FOUND'
  }
  return 'OTHER'
}

async function loadPage(ctx: Context): Promise<void> {
  const id = ++latestGet
  try {
    const data: DashboardTaskPage = await getDashboardTasks(
      ctx.metric,
      ctx.page,
      DASHBOARD_TASKS_PAGE_SIZE,
    )
    if (!isCurrent(ctx) || id !== latestGet) return
    if (!data || !Array.isArray(data.content)) throw new Error('Unreadable dashboard task list')
    setSnapshot({
      status: 'ready',
      metric: ctx.metric,
      items: data.content,
      page: Number.isSafeInteger(data.page) ? (data.page as number) : ctx.page,
      size: Number.isSafeInteger(data.size) ? (data.size as number) : DASHBOARD_TASKS_PAGE_SIZE,
      totalPages: Number.isSafeInteger(data.totalPages) ? (data.totalPages as number) : 0,
      totalElements: Number.isSafeInteger(data.totalElements) ? (data.totalElements as number) : 0,
    })
  } catch (error) {
    if (!isCurrent(ctx) || id !== latestGet) return
    const errorCode = errorCodeOf(error)
    const clearRows = errorCode === 'FORBIDDEN' || errorCode === 'RESOURCE_NOT_FOUND'
    setSnapshot({
      ...snapshot,
      status: 'error',
      items: clearRows ? [] : snapshot.items,
      errorCode,
      error,
    })
  }
}

function resetOnTokenChange(): void {
  epoch += 1
  latestGet += 1
  boundToken = getToken()
  setSnapshot(IDLE)
}

export function openDashboardTasks(): () => void {
  started = true
  boundToken = getToken()
  if (!unsubscribeToken) {
    unsubscribeToken = subscribeToken(() => {
      if (started && getToken() !== boundToken) resetOnTokenChange()
    })
  }
  return closeDashboardTasks
}

export function closeDashboardTasks(): void {
  started = false
  epoch += 1
  latestGet += 1
  if (unsubscribeToken) {
    unsubscribeToken()
    unsubscribeToken = null
  }
  setSnapshot(IDLE)
}

export function selectDashboardMetric(metric: DashboardMetric, page = 0): void {
  const token = getToken()
  const safePage = Number.isSafeInteger(page) && page >= 0 ? page : 0
  if (!started || !token) return
  const metricChanged = snapshot.metric !== metric
  const targetPage = metricChanged && page === 0 ? 0 : safePage
  epoch += 1
  setSnapshot({
    status: 'loading',
    metric,
    items: metricChanged ? [] : snapshot.items,
    page: targetPage,
    size: DASHBOARD_TASKS_PAGE_SIZE,
    totalPages: metricChanged ? 0 : snapshot.totalPages,
    totalElements: metricChanged ? 0 : snapshot.totalElements,
  })
  void loadPage({ token, epoch, metric, page: targetPage })
}

export function goToDashboardTasksPage(page: number): void {
  const token = getToken()
  if (!started || !token || !snapshot.metric || !Number.isSafeInteger(page) || page < 0) return
  epoch += 1
  const metric = snapshot.metric
  setSnapshot({
    ...snapshot,
    status: 'loading',
    page,
    errorCode: undefined,
    error: undefined,
  })
  void loadPage({ token, epoch, metric, page })
}

export function reloadDashboardTasks(): void {
  const token = getToken()
  if (!started || !token || !snapshot.metric) return
  epoch += 1
  const { metric, page } = snapshot
  setSnapshot({
    ...snapshot,
    status: 'loading',
    errorCode: undefined,
    error: undefined,
  })
  void loadPage({ token, epoch, metric, page })
}

export function clearDashboardTasks(): void {
  epoch += 1
  latestGet += 1
  setSnapshot(IDLE)
}

export function getDashboardTasksSnapshot(): DashboardTasksState {
  return snapshot
}

export function useDashboardTasks(): DashboardTasksState {
  return useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, getDashboardTasksSnapshot)
}
