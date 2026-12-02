import { useEffect } from 'react'
import { ChevronLeft, ChevronRight, Lock, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useCurrentUser } from '@/features/auth/session'
import { ApiError } from '@/lib/apiClient'

import type { GroupMember } from '../api/groupsApi'
import {
  addDays,
  dayLabel,
  dayName,
  daySegments,
  dayStartMs,
  describeDay,
  resolveTimeZone,
  weekBoundaries,
  weekLabel,
} from '../availability'
import {
  moveWeek,
  openAvailability,
  reloadAvailability,
  showWeekOf,
  useGroupAvailability,
  type AvailabilityState,
} from '../groupAvailabilityStore'
import { memberName } from '../labels'

const HEADING_ID = 'availability-heading'

function errorText(state: AvailabilityState): string {
  switch (state.errorCode) {
    case 'FORBIDDEN':
      return 'Bạn không còn là thành viên của nhóm này nên không xem được lịch bận/rảnh.'
    case 'RESOURCE_NOT_FOUND':
      return 'Không tìm thấy nhóm.'
    case 'INVALID_TIME_RANGE':
      return 'Khoảng thời gian không hợp lệ (tối đa 366 ngày).'
    default:
      return state.error instanceof ApiError
        ? `Không tải được lịch bận/rảnh (${state.error.status}). Vui lòng thử lại.`
        : 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.'
  }
}

type PanelProps = {
  /** The loaded group's id. */
  groupId: number
  /** Members of the loaded group: only used to show names next to the user ids of the response. */
  members: readonly GroupMember[]
  myUserId: number | undefined
}

/**
 * BUSY/FREE of the group's members for one week (flow 6, team design 03.09.49). Shows only when each member is
 * busy: the API returns no titles, notes or task ids, and nothing else is shown.
 */
export function GroupAvailabilityPanel({ groupId, members, myUserId }: PanelProps) {
  const state = useGroupAvailability()
  const current = useCurrentUser()
  // Account zone (fallback Asia/Ho_Chi_Minh), like /ai and fixed events; the browser zone is never used.
  const accountZone = resolveTimeZone(
    current.status === 'ready' ? current.user.timezone : undefined,
  )

  useEffect(() => openAvailability(groupId, new Date(), accountZone), [groupId, accountZone])

  const { weekStart, timeZone } = state
  const hasWeek = weekStart !== ''
  const bounds = hasWeek ? weekBoundaries(weekStart, timeZone) : []
  const days = hasWeek ? Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)) : []
  const loading = state.status === 'idle' || state.status === 'loading'
  const showGrid = hasWeek && state.members.length > 0

  function nameOf(userId: number | undefined): string {
    const member = members.find((item) => item.userId === userId)
    const name = memberName(member, 'Thành viên')
    return userId !== undefined && userId === myUserId ? `${name} (bạn)` : name
  }

  return (
    <section
      aria-labelledby={HEADING_ID}
      aria-busy={loading}
      className="mt-6 rounded-xl border border-border bg-card p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id={HEADING_ID} className="text-lg font-semibold text-foreground">
            Lịch bận/rảnh
          </h2>
          <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
            Tuần {hasWeek ? weekLabel(weekStart) : '…'} · Múi giờ {timeZone}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            aria-label="Tuần trước"
            onClick={() => moveWeek(-1)}
          >
            <ChevronLeft aria-hidden="true" />
            <span className="hidden sm:inline">Tuần trước</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => showWeekOf(new Date())}
          >
            Tuần này
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            aria-label="Tuần sau"
            onClick={() => moveWeek(1)}
          >
            <span className="hidden sm:inline">Tuần sau</span>
            <ChevronRight aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={loading}
            onClick={reloadAvailability}
          >
            <RefreshCw aria-hidden="true" />
            Tải lại
          </Button>
        </div>
      </div>

      {state.status === 'error' && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
        >
          <p>{errorText(state)}</p>
          {state.errorCode === 'OTHER' && (
            <Button type="button" variant="outline" className="h-11" onClick={reloadAvailability}>
              <RefreshCw aria-hidden="true" />
              Thử lại
            </Button>
          )}
        </div>
      )}

      {loading && !showGrid && (
        <p className="mt-4 rounded-md border border-border p-6 text-center text-sm text-muted-foreground">
          Đang tải lịch bận/rảnh…
        </p>
      )}
      {state.status === 'ready' && state.members.length === 0 && (
        <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Nhóm chưa có thành viên nào để hiển thị.
        </p>
      )}

      {showGrid && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[44rem] border-separate border-spacing-y-2 text-sm">
            <caption className="sr-only">
              Lịch bận/rảnh của thành viên, tuần {weekLabel(weekStart)}, múi giờ {timeZone}. Mỗi ô
              là một ngày từ 00:00 đến 24:00.
            </caption>
            <thead>
              <tr>
                <th scope="col" className="w-40 pr-3 text-left font-medium text-muted-foreground">
                  Thành viên
                </th>
                {days.map((day) => (
                  <th
                    key={day}
                    scope="col"
                    className="px-1 text-left font-medium text-muted-foreground"
                  >
                    <span aria-hidden="true">{dayLabel(day)}</span>
                    <span className="sr-only">{dayName(day)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {state.members.map((member, index) => (
                <tr key={member.userId ?? `row-${index}`}>
                  <th
                    scope="row"
                    className="max-w-40 truncate pr-3 text-left font-medium text-foreground"
                  >
                    {nameOf(member.userId)}
                  </th>
                  {days.map((day, dayIndex) => {
                    const dayStart = bounds[dayIndex]
                    const dayEnd = bounds[dayIndex + 1] ?? dayStartMs(addDays(day, 1), timeZone)
                    const segments = daySegments(member.busy, dayStart, dayEnd)
                    const text = describeDay(segments, dayEnd, timeZone)
                    return (
                      <td key={day} className="px-1 align-middle">
                        <div
                          title={text}
                          className="relative h-8 overflow-hidden rounded-md border border-border bg-background"
                        >
                          {segments.map((segment) => (
                            <span
                              key={segment.startMs}
                              aria-hidden="true"
                              className="absolute inset-y-0 bg-primary"
                              style={{ left: `${segment.left}%`, width: `${segment.width}%` }}
                            />
                          ))}
                        </div>
                        <span className="sr-only">{text}</span>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <span aria-hidden="true" className="inline-block size-3 rounded-sm bg-primary" />
          Bận
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-block size-3 rounded-sm border border-border bg-background"
          />
          Rảnh
        </span>
        <span className="inline-flex items-center gap-2">
          <Lock aria-hidden="true" className="size-4 shrink-0" />
          Chỉ hiển thị bận/rảnh, không chia sẻ tiêu đề, ghi chú hay chi tiết lịch cá nhân.
        </span>
      </div>
    </section>
  )
}
