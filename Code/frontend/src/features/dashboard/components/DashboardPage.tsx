import i18n from 'i18next'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Layers,
  ListTodo,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCurrentUser } from '@/features/auth/session'
import {
  DASHBOARD_METRIC_LABELS,
  dashboardTaskDestination,
  getDashboardSummary,
  isDashboardMetric,
  type DashboardMetric,
  type DashboardSummary,
} from '@/features/dashboard/api/dashboardApi'
import {
  clearDashboardTasks,
  openDashboardTasks,
  reloadDashboardTasks,
  selectDashboardMetric,
  useDashboardTasks,
  type DashboardTasksErrorCode,
} from '@/features/dashboard/dashboardTasksStore'
import { StatusBadge } from '@/features/tasks/components/TaskBadges'
import { formatTaskDateTime, resolveTaskTimeZone } from '@/features/tasks/taskTime'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'
import { cn } from '@/lib/utils'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; summary: DashboardSummary }

function parseMetricParam(raw: string | null): DashboardMetric | null {
  return isDashboardMetric(raw) ? raw : null
}

function parsePageParam(raw: string | null): number {
  if (!raw || !/^\d+$/.test(raw)) return 0
  const parsed = Number(raw)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0
}

function tasksErrorMessage(errorCode: DashboardTasksErrorCode | undefined, error: unknown): string {
  if (errorCode === 'FORBIDDEN') return i18n.t('dashboardPage.banKhongCoQuyenXem')
  if (errorCode === 'RESOURCE_NOT_FOUND') return i18n.t('dashboardPage.khongTimThayDuLieu')
  if (error instanceof ApiError) {
    return i18n.t('dashboardPage.khongTaiDuocDanhSach', { errorStatus: error.status })
  }
  return i18n.t('dashboardPage.khongTheTaiDanhSach')
}

export function DashboardPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedMetric = parseMetricParam(searchParams.get('metric'))
  const requestedPage = parsePageParam(searchParams.get('page'))

  const currentUser = useCurrentUser()
  const timeZone = resolveTaskTimeZone(
    currentUser.status === 'ready' ? currentUser.user.timezone : undefined,
  )
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const tasksState = useDashboardTasks()
  const requestSeqRef = useRef(0)
  const boundTokenRef = useRef<string | null>(getToken())

  const clearMetricParams = useCallback(() => {
    setSearchParams(
      (prev) => {
        if (!prev.has('metric') && !prev.has('page')) return prev
        const next = new URLSearchParams(prev)
        next.delete('metric')
        next.delete('page')
        return next
      },
      { replace: true },
    )
  }, [setSearchParams])

  const fetchSummary = useCallback((seq: number, tokenAtStart: string | null) => {
    if (!tokenAtStart) {
      setState({ status: 'loading' })
      return
    }
    getDashboardSummary().then(
      (summary) => {
        if (requestSeqRef.current !== seq || getToken() !== tokenAtStart) return
        setState({ status: 'ready', summary })
      },
      (error: unknown) => {
        if (requestSeqRef.current !== seq || getToken() !== tokenAtStart) return
        const message =
          error instanceof ApiError ? error.message : i18n.t('dashboardPage.khongTheTaiDuLieu')
        setState({ status: 'error', message })
      },
    )
  }, [])

  const triggerReload = useCallback(() => {
    const seq = ++requestSeqRef.current
    setState({ status: 'loading' })
    fetchSummary(seq, getToken())
    if (requestedMetric !== null) {
      reloadDashboardTasks()
    }
  }, [fetchSummary, requestedMetric])

  useEffect(() => {
    return openDashboardTasks()
  }, [])

  useEffect(() => {
    if (requestedMetric === null) {
      clearDashboardTasks()
      return
    }
    selectDashboardMetric(requestedMetric, requestedPage)
  }, [requestedMetric, requestedPage])

  useEffect(() => {
    const initialSeq = ++requestSeqRef.current
    boundTokenRef.current = getToken()
    fetchSummary(initialSeq, boundTokenRef.current)

    return subscribeToken(() => {
      const nextToken = getToken()
      if (nextToken === boundTokenRef.current) return
      boundTokenRef.current = nextToken
      clearMetricParams()
      const seq = ++requestSeqRef.current
      setState({ status: 'loading' })
      fetchSummary(seq, nextToken)
    })
  }, [fetchSummary, clearMetricParams])

  function handleSelectMetric(metric: DashboardMetric) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('metric', metric)
        next.set('page', '0')
        return next
      },
      { replace: false },
    )
  }

  function handlePageChange(nextPage: number) {
    if (requestedMetric === null || nextPage < 0) return
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('metric', requestedMetric)
        next.set('page', String(nextPage))
        return next
      },
      { replace: false },
    )
  }

  const completionRate =
    state.status === 'ready' && state.summary.total > 0
      ? Math.round((state.summary.completed / state.summary.total) * 100)
      : 0

  const listLoading = tasksState.status === 'loading'
  const listBlocked =
    tasksState.status === 'error' &&
    (tasksState.errorCode === 'FORBIDDEN' || tasksState.errorCode === 'RESOURCE_NOT_FOUND')
  const lastPage = Math.max(tasksState.totalPages - 1, 0)

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-6xl space-y-8">
      <PageHeader
        eyebrow={t('dashboard.eyebrow')}
        title={
          currentUser.status === 'ready' && currentUser.user.fullName
            ? t('dashboard.greeting', { name: currentUser.user.fullName })
            : t('dashboard.title')
        }
        description={t('dashboard.description')}
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              className="rounded-full"
              onClick={triggerReload}
              disabled={state.status === 'loading' || listLoading}
            >
              <RefreshCw
                aria-hidden="true"
                className={
                  state.status === 'loading' || listLoading ? 'size-4 animate-spin' : 'size-4'
                }
              />
              {t('common.reload')}
            </Button>
            <Button
              asChild
              className="rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet text-white shadow-sm shadow-primary/20 hover:opacity-95"
            >
              <Link to="/tasks">
                <ListTodo aria-hidden="true" className="size-4" />
                {t('dashboard.quickActions.tasks')}
              </Link>
            </Button>
          </>
        }
      />

      {state.status === 'loading' && (
        <div
          role="status"
          aria-live="polite"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5"
        >
          {Array.from({ length: 5 }).map((_, index) => (
            <div
              key={index}
              className="h-32 rounded-2xl border border-border bg-card p-5 shadow-2xs"
            >
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-4 h-8 w-14" />
              <Skeleton className="mt-3 h-3 w-32" />
            </div>
          ))}
        </div>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="rounded-xl border border-destructive-border bg-destructive-soft p-6 text-destructive-soft-foreground"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
              <div>
                <h2 className="font-semibold">{t('dashboardPage.khongTaiDuocThongKe')}</h2>
                <p className="mt-1 text-sm opacity-90">{state.message}</p>
              </div>
            </div>
            <Button type="button" variant="outline" onClick={triggerReload}>
              {t('common.retry')}
            </Button>
          </div>
        </div>
      )}

      {state.status === 'ready' && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <button
              type="button"
              aria-pressed={requestedMetric === 'TOTAL'}
              onClick={() => handleSelectMetric('TOTAL')}
              className={cn(
                'cursor-pointer rounded-2xl border bg-card p-5 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-primary/60 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none',
                requestedMetric === 'TOTAL'
                  ? 'border-primary ring-2 ring-primary/20'
                  : 'border-border',
              )}
            >
              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                <span>{t('dashboard.metrics.total')}</span>
                <span className="inline-flex size-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Layers aria-hidden="true" className="size-4" />
                </span>
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-foreground">
                {state.summary.total}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('dashboardPage.caNhanAmpViecNhom')}
              </p>
            </button>

            <button
              type="button"
              aria-pressed={requestedMetric === 'COMPLETED'}
              onClick={() => handleSelectMetric('COMPLETED')}
              className={cn(
                'cursor-pointer rounded-2xl border bg-card p-5 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-success hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none',
                requestedMetric === 'COMPLETED'
                  ? 'border-success ring-2 ring-success/25'
                  : 'border-success-border',
              )}
            >
              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                <span>{t('dashboard.metrics.completed')}</span>
                <span className="inline-flex size-8 items-center justify-center rounded-xl bg-success-soft text-success">
                  <CheckCircle2 aria-hidden="true" className="size-4" />
                </span>
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-foreground">
                {state.summary.completed}
              </p>
              <p className="mt-1 text-xs text-success-soft-foreground">
                {t('dashboardPage.tyLeHoanThanhCompletionrate', { completionRate })}
              </p>
            </button>

            <button
              type="button"
              aria-pressed={requestedMetric === 'IN_PROGRESS'}
              onClick={() => handleSelectMetric('IN_PROGRESS')}
              className={cn(
                'cursor-pointer rounded-2xl border bg-card p-5 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-primary/60 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none',
                requestedMetric === 'IN_PROGRESS'
                  ? 'border-primary ring-2 ring-primary/20'
                  : 'border-border',
              )}
            >
              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                <span>{t('dashboard.metrics.inProgress')}</span>
                <span className="inline-flex size-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <ListTodo aria-hidden="true" className="size-4" />
                </span>
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-foreground">
                {state.summary.inProgress}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('dashboardPage.trangThaiDangLam')}
              </p>
            </button>

            <button
              type="button"
              aria-pressed={requestedMetric === 'DUE_SOON'}
              onClick={() => handleSelectMetric('DUE_SOON')}
              className={cn(
                'cursor-pointer rounded-2xl border bg-card p-5 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-warning hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none',
                requestedMetric === 'DUE_SOON'
                  ? 'border-warning ring-2 ring-warning/25'
                  : 'border-warning-border',
              )}
            >
              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                <span>{t('dashboard.metrics.dueSoon')}</span>
                <span className="inline-flex size-8 items-center justify-center rounded-xl bg-warning-soft text-warning">
                  <Clock aria-hidden="true" className="size-4" />
                </span>
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-foreground">
                {state.summary.dueSoon}
              </p>
              <p className="mt-1 text-xs text-warning-soft-foreground">
                {t('dashboardPage.canUuTienHoanTat')}
              </p>
            </button>

            <button
              type="button"
              aria-pressed={requestedMetric === 'OVERDUE'}
              onClick={() => handleSelectMetric('OVERDUE')}
              className={cn(
                'cursor-pointer rounded-2xl border bg-card p-5 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-destructive hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none',
                requestedMetric === 'OVERDUE'
                  ? 'border-destructive ring-2 ring-destructive/25'
                  : 'border-destructive-border',
              )}
            >
              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                <span>{t('dashboard.metrics.overdue')}</span>
                <span className="inline-flex size-8 items-center justify-center rounded-xl bg-destructive-soft text-destructive">
                  <AlertTriangle aria-hidden="true" className="size-4" />
                </span>
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-destructive">
                {state.summary.overdue}
              </p>
              <p className="mt-1 text-xs text-destructive-soft-foreground">
                {t('dashboardPage.chuaHoanThanhSauDeadline')}
              </p>
            </button>
          </div>

          {tasksState.metric !== null && (
            <section
              aria-labelledby="dashboard-metric-panel-title"
              aria-busy={listLoading}
              className="rounded-2xl border border-border bg-card p-6 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2
                    id="dashboard-metric-panel-title"
                    className="text-lg font-semibold text-foreground"
                  >
                    {DASHBOARD_METRIC_LABELS[tasksState.metric]}
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
                    {tasksState.status === 'ready'
                      ? t('dashboardPage.tasksstatetotalelementsCongViecMuiGio', {
                          tasksStateTotalElements: tasksState.totalElements,
                          timeZone,
                        })
                      : t('dashboardPage.muiGioTimezone', { timeZone })}
                  </p>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  className="h-11 rounded-full"
                  onClick={clearMetricParams}
                >
                  <X aria-hidden="true" className="size-4" />
                  {t('common.close')}
                </Button>
              </div>

              {listLoading && tasksState.items.length === 0 && (
                <p role="status" className="mt-4 text-sm text-muted-foreground">
                  {t('dashboardPage.dangTaiDanhSachCong')}
                </p>
              )}

              {tasksState.status === 'error' && (
                <div
                  role="alert"
                  className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
                >
                  <span>{tasksErrorMessage(tasksState.errorCode, tasksState.error)}</span>
                  {!listBlocked && (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      onClick={reloadDashboardTasks}
                    >
                      {t('dashboardPage.thuLai')}
                    </Button>
                  )}
                </div>
              )}

              {tasksState.status === 'ready' && tasksState.items.length === 0 && (
                <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  {t('dashboardPage.khongCoCongViecNao')}
                </p>
              )}

              {tasksState.items.length > 0 && (
                <ul className="mt-4 divide-y divide-border rounded-lg border border-border">
                  {tasksState.items.map((item, index) => {
                    const dest = dashboardTaskDestination(item)
                    const isPersonal = item.groupId === null || item.groupId === undefined
                    return (
                      <li
                        key={`${item.groupId ?? 'personal'}-${item.taskId ?? index}`}
                        className="flex flex-wrap items-center justify-between gap-3 p-4"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-foreground">
                              {item.title?.trim() || t('dashboardPage.khongCoTieuDe')}
                            </span>
                            <Badge variant="neutral">
                              {isPersonal
                                ? t('dashboardPage.congViecCaNhan')
                                : t('dashboardPage.congViecNhom')}
                            </Badge>
                            {item.status && <StatusBadge status={item.status} />}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {t('dashboardPage.hanChot')}{' '}
                            {formatTaskDateTime(
                              item.deadline,
                              timeZone,
                              t('dashboardPage.khongDatHanChot'),
                            )}
                          </p>
                        </div>

                        {dest && (
                          <Button asChild variant="outline" size="sm" className="h-10">
                            <Link to={dest}>
                              {t('dashboardPage.xemChiTiet')}
                              <ExternalLink aria-hidden="true" className="size-3.5" />
                            </Link>
                          </Button>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}

              {tasksState.totalPages > 1 && (
                <nav
                  aria-label={t('dashboardPage.phanTrangDanhSachCong')}
                  className="mt-4 flex items-center justify-between gap-3"
                >
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11"
                    disabled={listLoading || tasksState.page <= 0}
                    onClick={() => handlePageChange(tasksState.page - 1)}
                  >
                    <ChevronLeft aria-hidden="true" />
                    {t('dashboardPage.trangTruoc')}
                  </Button>
                  <span className="text-sm text-muted-foreground" aria-live="polite">
                    {t('common.pageOf', {
                      page: tasksState.page + 1,
                      total: tasksState.totalPages,
                    })}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11"
                    disabled={listLoading || tasksState.page >= lastPage}
                    onClick={() => handlePageChange(tasksState.page + 1)}
                  >
                    {t('common.nextPage')}
                    <ChevronRight aria-hidden="true" />
                  </Button>
                </nav>
              )}
            </section>
          )}

          {state.summary.total === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Layers aria-hidden="true" className="size-6" />
              </div>
              <h2 className="mt-4 text-lg font-semibold text-foreground">
                {t('dashboardPage.chuaCoCongViecNao')}
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                {t('dashboardPage.batDauBangCachTao')}
                {t('dashboardPage.hocTapVaLamViec')}
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <Button asChild>
                  <Link to="/tasks">
                    {t('dashboardPage.taoCongViecDauTien')}
                    <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link to="/ai">
                    <Sparkles aria-hidden="true" className="size-4" />
                    {t('dashboardPage.taoBangTroLyAi')}
                  </Link>
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[repeat(3,minmax(0,1fr))]">
              <div className="rounded-xl border border-border bg-card p-6 lg:col-span-2">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-foreground">
                      {t('dashboardPage.tienDoHoanThanh')}
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {t('dashboardPage.tongHopDuaTrenDanh')} (BR-15).
                    </p>
                  </div>
                  <span className="rounded-full bg-success-soft px-3 py-1 text-sm font-semibold text-success-soft-foreground">
                    {completionRate}%
                  </span>
                </div>

                <div
                  role="progressbar"
                  aria-valuenow={completionRate}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={t('dashboardPage.tyLeHoanThanhCong')}
                  className="mt-5 h-3 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full bg-success transition-all duration-300"
                    style={{ width: `${completionRate}%` }}
                  />
                </div>

                <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-border pt-4 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-muted-foreground">{t('dashboardPage.tongSo')}</dt>
                    <dd className="mt-1 font-semibold text-foreground">{state.summary.total}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t('dashboardPage.hoanThanh')}</dt>
                    <dd className="mt-1 font-semibold text-success">{state.summary.completed}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t('dashboardPage.sapDenHan')}</dt>
                    <dd className="mt-1 font-semibold text-warning">{state.summary.dueSoon}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t('dashboardPage.quaHan')}</dt>
                    <dd className="mt-1 font-semibold text-destructive">{state.summary.overdue}</dd>
                  </div>
                </dl>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-border bg-card p-6">
                <div>
                  <h2 className="text-base font-semibold text-foreground">
                    {t('dashboardPage.thaoTacNhanh')}
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t('dashboardPage.chuyenNhanhSangCacPhan')}
                  </p>
                </div>
                <div className="mt-6 space-y-3">
                  <Button
                    asChild
                    variant="outline"
                    className="h-auto min-h-11 w-full justify-between py-2 whitespace-normal"
                  >
                    <Link to="/tasks">
                      <span className="flex min-w-0 items-center gap-2">
                        <ListTodo aria-hidden="true" className="size-4 text-primary" />
                        {t('dashboardPage.xemDanhSachCongViec')}
                      </span>
                      <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                    </Link>
                  </Button>
                  <Button
                    asChild
                    variant="outline"
                    className="h-auto min-h-11 w-full justify-between py-2 whitespace-normal"
                  >
                    <Link to="/schedule">
                      <span className="flex min-w-0 items-center gap-2">
                        <CalendarDays aria-hidden="true" className="size-4 text-primary" />
                        {t('dashboardPage.lapLichThongMinh')}
                      </span>
                      <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                    </Link>
                  </Button>
                  <Button
                    asChild
                    variant="outline"
                    className="h-auto min-h-11 w-full justify-between py-2 whitespace-normal"
                  >
                    <Link to="/ai">
                      <span className="flex min-w-0 items-center gap-2">
                        <Sparkles aria-hidden="true" className="size-4 text-primary" />
                        {t('dashboardPage.phanTichViecBangAi')}
                      </span>
                      <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                    </Link>
                  </Button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
