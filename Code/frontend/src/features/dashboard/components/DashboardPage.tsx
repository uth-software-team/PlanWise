import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock,
  Layers,
  ListTodo,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { Link } from 'react-router-dom'

import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'
import { getDashboardSummary, type DashboardSummary } from '@/features/dashboard/api/dashboardApi'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; summary: DashboardSummary }

export function DashboardPage() {
  const currentUser = useCurrentUser()
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const requestSeqRef = useRef(0)

  const fetchSummary = useCallback((seq: number, tokenAtStart: string | null) => {
    getDashboardSummary().then(
      (summary) => {
        if (requestSeqRef.current !== seq || getToken() !== tokenAtStart) return
        setState({ status: 'ready', summary })
      },
      (error: unknown) => {
        if (requestSeqRef.current !== seq || getToken() !== tokenAtStart) return
        const message =
          error instanceof ApiError
            ? error.message
            : 'Không thể tải dữ liệu tổng quan công việc. Vui lòng thử lại.'
        setState({ status: 'error', message })
      },
    )
  }, [])

  const triggerReload = useCallback(() => {
    const seq = ++requestSeqRef.current
    setState({ status: 'loading' })
    fetchSummary(seq, getToken())
  }, [fetchSummary])

  useEffect(() => {
    const initialSeq = ++requestSeqRef.current
    fetchSummary(initialSeq, getToken())

    return subscribeToken(() => {
      triggerReload()
    })
  }, [fetchSummary, triggerReload])

  const greetingName =
    currentUser.status === 'ready' && currentUser.user.fullName
      ? `, ${currentUser.user.fullName}`
      : ''

  const completionRate =
    state.status === 'ready' && state.summary.total > 0
      ? Math.round((state.summary.completed / state.summary.total) * 100)
      : 0

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-6xl space-y-8">
      <PageHeader
        eyebrow="Không gian cá nhân"
        title={`Tổng quan${greetingName}`}
        description="Theo dõi nhanh tiến độ công việc cá nhân, nhiệm vụ được giao và các mốc hạn sắp tới."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={triggerReload}
              disabled={state.status === 'loading'}
            >
              <RefreshCw
                aria-hidden="true"
                className={state.status === 'loading' ? 'size-4 animate-spin' : 'size-4'}
              />
              Làm mới
            </Button>
            <Button asChild>
              <Link to="/tasks">
                <ListTodo aria-hidden="true" className="size-4" />
                Quản lý công việc
              </Link>
            </Button>
          </>
        }
      />

      {state.status === 'loading' && (
        <div role="status" aria-live="polite" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, index) => (
            <div
              key={index}
              className="h-32 animate-pulse rounded-xl border border-border bg-card p-5"
            >
              <div className="h-4 w-24 rounded bg-muted" />
              <div className="mt-4 h-8 w-14 rounded bg-muted" />
              <div className="mt-3 h-3 w-32 rounded bg-muted" />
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
                <h2 className="font-semibold">Không tải được thống kê tổng quan</h2>
                <p className="mt-1 text-sm opacity-90">{state.message}</p>
              </div>
            </div>
            <Button type="button" variant="outline" onClick={triggerReload}>
              Thử lại
            </Button>
          </div>
        </div>
      )}

      {state.status === 'ready' && state.summary.total === 0 && (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Layers aria-hidden="true" className="size-6" />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-foreground">
            Chưa có công việc nào trong không gian của bạn
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            Bắt đầu bằng cách tạo công việc mới hoặc dùng Trợ lý AI để phân tích nhanh kế hoạch học
            tập và làm việc.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Button asChild>
              <Link to="/tasks">
                Tạo công việc đầu tiên
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/ai">
                <Sparkles aria-hidden="true" className="size-4" />
                Tạo bằng Trợ lý AI
              </Link>
            </Button>
          </div>
        </div>
      )}

      {state.status === 'ready' && state.summary.total > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <article className="rounded-xl border border-border bg-card p-5 shadow-xs">
              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                <span>Tổng công việc</span>
                <Layers aria-hidden="true" className="size-4 text-primary" />
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-foreground">
                {state.summary.total}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Cá nhân &amp; việc nhóm đã nhận</p>
            </article>

            <article className="rounded-xl border border-success-border bg-card p-5 shadow-xs">
              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                <span>Đã hoàn thành</span>
                <CheckCircle2 aria-hidden="true" className="size-4 text-success" />
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-foreground">
                {state.summary.completed}
              </p>
              <p className="mt-1 text-xs text-success-soft-foreground">
                Tỷ lệ hoàn thành {completionRate}%
              </p>
            </article>

            <article className="rounded-xl border border-border bg-card p-5 shadow-xs">
              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                <span>Đang thực hiện</span>
                <ListTodo aria-hidden="true" className="size-4 text-primary" />
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-foreground">
                {state.summary.inProgress}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Trạng thái IN_PROGRESS</p>
            </article>

            <article className="rounded-xl border border-warning-border bg-card p-5 shadow-xs">
              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                <span>Sắp đến hạn (24h)</span>
                <Clock aria-hidden="true" className="size-4 text-warning" />
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-foreground">
                {state.summary.dueSoon}
              </p>
              <p className="mt-1 text-xs text-warning-soft-foreground">Cần ưu tiên hoàn tất sớm</p>
            </article>

            <article className="rounded-xl border border-destructive-border bg-card p-5 shadow-xs">
              <div className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                <span>Quá hạn</span>
                <AlertTriangle aria-hidden="true" className="size-4 text-destructive" />
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-destructive">
                {state.summary.overdue}
              </p>
              <p className="mt-1 text-xs text-destructive-soft-foreground">
                Chưa hoàn thành sau deadline
              </p>
            </article>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <div className="rounded-xl border border-border bg-card p-6 lg:col-span-2">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-foreground">Tiến độ hoàn thành</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Tổng hợp dựa trên danh sách công việc cá nhân và công việc nhóm đã chấp nhận
                    (BR-15).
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
                aria-label="Tỷ lệ hoàn thành công việc"
                className="mt-5 h-3 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-success transition-all duration-300"
                  style={{ width: `${completionRate}%` }}
                />
              </div>

              <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-border pt-4 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground">Tổng số</dt>
                  <dd className="mt-1 font-semibold text-foreground">{state.summary.total}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Hoàn thành</dt>
                  <dd className="mt-1 font-semibold text-success">{state.summary.completed}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Sắp đến hạn</dt>
                  <dd className="mt-1 font-semibold text-warning">{state.summary.dueSoon}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Quá hạn</dt>
                  <dd className="mt-1 font-semibold text-destructive">{state.summary.overdue}</dd>
                </div>
              </dl>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-border bg-card p-6">
              <div>
                <h2 className="text-base font-semibold text-foreground">Thao tác nhanh</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Chuyển nhanh sang các phân hệ chính để sắp xếp lịch và xử lý công việc.
                </p>
              </div>
              <div className="mt-6 space-y-3">
                <Button asChild variant="outline" className="w-full justify-between">
                  <Link to="/tasks">
                    <span className="flex items-center gap-2">
                      <ListTodo aria-hidden="true" className="size-4 text-primary" />
                      Xem danh sách công việc
                    </span>
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                </Button>
                <Button asChild variant="outline" className="w-full justify-between">
                  <Link to="/schedule">
                    <span className="flex items-center gap-2">
                      <CalendarDays aria-hidden="true" className="size-4 text-primary" />
                      Lập lịch thông minh
                    </span>
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                </Button>
                <Button asChild variant="outline" className="w-full justify-between">
                  <Link to="/ai">
                    <span className="flex items-center gap-2">
                      <Sparkles aria-hidden="true" className="size-4 text-primary" />
                      Phân tích việc bằng AI
                    </span>
                    <ArrowRight aria-hidden="true" className="size-4" />
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
