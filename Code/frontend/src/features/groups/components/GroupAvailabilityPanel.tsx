import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import {
  AlertCircle,
  CalendarClock,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useCurrentUser } from '@/features/auth/session'
import { ApiError } from '@/lib/apiClient'
import { cn } from '@/lib/utils'

import type { DailyWindow, Occurrence } from '../api/availabilityApi'
import type { ExpectedParticipant } from '../api/groupEventsApi'
import type { GroupMember } from '../api/groupsApi'
import {
  activeMembersOf,
  addDays,
  civilDateOf,
  dayBusyRanges,
  dayLabel,
  dayName,
  daySegments,
  dayStartMs,
  DEFAULT_COMMON_DAYS,
  describeDay,
  formatOccurrenceBadge,
  formatSlotRange,
  MAX_COMMON_DAYS,
  MAX_COMMON_DURATION_MINUTES,
  MIN_COMMON_DURATION_MINUTES,
  participantStatusLabel,
  participantStatusVariant,
  reconcileRequiredParticipantIds,
  reconcileSelectedParticipantIds,
  resolveTimeZone,
  validateCommonTimesInput,
  weekBoundaries,
  weekLabel,
  type CivilDate,
} from '../availability'
import {
  invalidateCommonTimes,
  loadMoreCommonTimes,
  openCommonTimes,
  searchCommonTimes,
  useCommonTimes,
  type CommonTimesState,
} from '../commonTimesStore'
import {
  moveWeek,
  openAvailability,
  reloadAvailability,
  showWeekOf,
  useGroupAvailability,
  type AvailabilityState,
} from '../groupAvailabilityStore'
import { reloadGroup } from '../groupDetailStore'
import { memberName } from '../labels'
import { CreateGroupEventDialog, type SelectedCommonSlot } from './CreateGroupEventDialog'
import { ParticipantPicker } from './ParticipantPicker'

const HEADING_ID = 'availability-heading'
const DURATION_PRESETS = [30, 60] as const

type PlannerMode = 'common' | 'person'

function personErrorText(state: AvailabilityState): string {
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

function commonErrorText(state: CommonTimesState): string {
  switch (state.errorCode) {
    case 'FORBIDDEN':
      return 'Bạn không còn là thành viên đang hoạt động của nhóm này.'
    case 'RESOURCE_NOT_FOUND':
      return 'Không tìm thấy nhóm hoặc danh sách thành viên đã thay đổi.'
    case 'INVALID_TIME_RANGE':
      return `Khoảng ngày không hợp lệ (tối đa ${MAX_COMMON_DAYS} ngày liên tiếp).`
    case 'INVALID_INPUT':
      return (
        state.fieldErrors.participantIds ??
        state.fieldErrors.durationMinutes ??
        state.fieldErrors.startDate ??
        state.fieldErrors.endDate ??
        'Thông tin tìm kiếm hoặc danh sách thành viên không hợp lệ. Vui lòng kiểm tra lại.'
      )
    default:
      return state.error instanceof ApiError
        ? `Không tìm được giờ chung (${state.error.status}). Vui lòng thử lại.`
        : 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.'
  }
}

function toExpectedParticipants(participants: Occurrence['participants']): ExpectedParticipant[] {
  return (participants ?? [])
    .filter(
      (p): p is { userId: number; status: 'AVAILABLE' | 'UNCONFIRMED' } =>
        typeof p.userId === 'number' && (p.status === 'AVAILABLE' || p.status === 'UNCONFIRMED'),
    )
    .map((p) => ({ userId: p.userId, status: p.status }))
}

type PanelProps = {
  /** The loaded group's id. */
  groupId: number
  /** Members of the loaded group from Group Detail. */
  members: readonly GroupMember[]
  myUserId: number | undefined
  isLeader?: boolean
}

/**
 * Group Availability Planner:
 * - Default mode: "Tìm giờ chung" (POST /v1/groups/{id}/availability/common-times)
 * - Secondary mode: "Theo từng người" (GET /v1/groups/{id}/availability)
 * Shares a participant picker across modes and preserves privacy (never displays event titles/notes).
 */
export function GroupAvailabilityPanel({
  groupId,
  members,
  myUserId,
  isLeader = false,
}: PanelProps) {
  const personState = useGroupAvailability()
  const commonState = useCommonTimes()
  const current = useCurrentUser()
  const accountZone = resolveTimeZone(
    current.status === 'ready' ? current.user.timezone : undefined,
  )

  const [mode, setMode] = useState<PlannerMode>('common')
  const tabCommonId = useId()
  const tabPersonId = useId()
  const panelCommonId = useId()
  const panelPersonId = useId()
  const startDateId = useId()
  const endDateId = useId()
  const durationId = useId()
  const preferredDateId = useId()
  const preferredTimeId = useId()

  // Shared participant selection reconciled on group, account, or roster changes.
  const [selectedIds, setSelectedIds] = useState<number[]>(() =>
    reconcileSelectedParticipantIds([], members, true),
  )
  const [requiredIds, setRequiredIds] = useState<number[]>([])
  const prevContextRef = useRef<{ groupId: number; myUserId: number | undefined }>({
    groupId,
    myUserId,
  })
  const prevMembersRef = useRef<readonly GroupMember[]>(members)

  // Common-times form inputs (default 7 days, max 30 days, never expanded automatically).
  const [startDate, setStartDate] = useState<string>(() => civilDateOf(Date.now(), accountZone))
  const [endDate, setEndDate] = useState<string>(() =>
    addDays(civilDateOf(Date.now(), accountZone), DEFAULT_COMMON_DAYS - 1),
  )
  const [durationInput, setDurationInput] = useState<string>('60')
  const [preferredDate, setPreferredDate] = useState<string>('')
  const [preferredTime, setPreferredTime] = useState<string>('')
  const [dailyWindows, setDailyWindows] = useState<DailyWindow[]>([])
  const [includeOutsideWindows, setIncludeOutsideWindows] = useState<boolean>(false)
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({})
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({})
  const [selectedOccByDate, setSelectedOccByDate] = useState<Record<string, 'FIRST' | 'SECOND'>>({})

  // Create group event dialog
  const [createOpen, setCreateOpen] = useState(false)
  const [createSlot, setCreateSlot] = useState<SelectedCommonSlot | null>(null)
  const [createdBanner, setCreatedBanner] = useState<string | null>(null)

  // By-person selected day for exact busy interval inspection.
  const [selectedDay, setSelectedDay] = useState<CivilDate | null>(null)

  useEffect(() => {
    const closePerson = openAvailability(groupId, new Date(), accountZone)
    const closeCommon = openCommonTimes(groupId)
    return () => {
      closePerson()
      closeCommon()
    }
  }, [groupId, accountZone])

  useEffect(() => {
    const contextChanged =
      prevContextRef.current.groupId !== groupId || prevContextRef.current.myUserId !== myUserId
    const rosterChanged = prevMembersRef.current !== members
    if (!contextChanged && !rosterChanged) return

    prevContextRef.current = { groupId, myUserId }
    prevMembersRef.current = members

    const nextSelected = reconcileSelectedParticipantIds(selectedIds, members, contextChanged)
    setSelectedIds(nextSelected)
    setRequiredIds((prev) =>
      contextChanged ? [] : reconcileRequiredParticipantIds(prev, nextSelected),
    )
    invalidateCommonTimes()
    setExpandedKeys({})
    setSelectedOccByDate({})
    setValidationErrors({})
    if (contextChanged) {
      const today = civilDateOf(Date.now(), accountZone)
      setStartDate(today)
      setEndDate(addDays(today, DEFAULT_COMMON_DAYS - 1))
      setPreferredDate('')
      setPreferredTime('')
      setDailyWindows([])
      setIncludeOutsideWindows(false)
      setSelectedDay(null)
      setCreatedBanner(null)
    }
  }, [groupId, myUserId, members, accountZone, selectedIds])

  function resetSearchState() {
    invalidateCommonTimes()
    setExpandedKeys({})
    setSelectedOccByDate({})
    setCreatedBanner(null)
  }

  function handleSelectionChange(nextIds: number[]) {
    setSelectedIds(nextIds)
    setRequiredIds((prev) => reconcileRequiredParticipantIds(prev, nextIds))
    resetSearchState()
    setValidationErrors((prev) => {
      if (!prev.participantIds) return prev
      const next = { ...prev }
      delete next.participantIds
      return next
    })
  }

  function handleRequiredChange(nextRequired: number[]) {
    setRequiredIds(reconcileRequiredParticipantIds(nextRequired, selectedIds))
    resetSearchState()
  }

  function handleFieldEdit(field: string) {
    resetSearchState()
    setValidationErrors((prev) => {
      if (!prev[field]) return prev
      const next = { ...prev }
      delete next[field]
      return next
    })
  }

  function runSearch(outsideFlag = includeOutsideWindows) {
    const check = validateCommonTimesInput({
      startDate,
      endDate,
      durationMinutes: Number(durationInput),
      participantIds: selectedIds,
      requiredParticipantIds: requiredIds,
      preferredDate,
      preferredTime,
      dailyWindows,
      includeOutsideWindows: outsideFlag,
    })
    if (!check.ok) {
      setValidationErrors(check.fieldErrors)
      return
    }
    setValidationErrors({})
    setExpandedKeys({})
    setSelectedOccByDate({})
    void searchCommonTimes(check.value)
  }

  function handleCommonSubmit(event: FormEvent) {
    event.preventDefault()
    runSearch(includeOutsideWindows)
  }

  function handleExpandOutsideWindows() {
    setIncludeOutsideWindows(true)
    runSearch(true)
  }

  function addDailyWindow() {
    setDailyWindows((prev) => [...prev, { start: '09:00', end: '17:00' }])
    handleFieldEdit('dailyWindows')
  }

  function updateDailyWindow(index: number, patch: Partial<DailyWindow>) {
    setDailyWindows((prev) => prev.map((w, i) => (i === index ? { ...w, ...patch } : w)))
    handleFieldEdit('dailyWindows')
  }

  function removeDailyWindow(index: number) {
    setDailyWindows((prev) => prev.filter((_, i) => i !== index))
    handleFieldEdit('dailyWindows')
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentMode: PlannerMode) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      const nextMode: PlannerMode = currentMode === 'common' ? 'person' : 'common'
      setMode(nextMode)
      const nextTab = document.getElementById(nextMode === 'common' ? tabCommonId : tabPersonId)
      nextTab?.focus()
    }
  }

  function toggleExpanded(key: string) {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  function openCreateDialog(slot: SelectedCommonSlot) {
    setCreateSlot(slot)
    setCreateOpen(true)
  }

  const activeMembers = useMemo(() => activeMembersOf(members), [members])

  function nameOf(userId: number | undefined): string {
    const member = members.find((item) => item.userId === userId)
    const name = memberName(member, 'Thành viên')
    return userId !== undefined && userId === myUserId ? `${name} (bạn)` : name
  }

  // By-person derived data
  const { weekStart, timeZone } = personState
  const hasWeek = weekStart !== ''
  const bounds = hasWeek ? weekBoundaries(weekStart, timeZone) : []
  const days = hasWeek ? Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)) : []
  const personLoading = personState.status === 'idle' || personState.status === 'loading'

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const visiblePersonMembers = useMemo(
    () =>
      personState.members.filter(
        (member) => typeof member.userId === 'number' && selectedSet.has(member.userId),
      ),
    [personState.members, selectedSet],
  )

  const showGrid = hasWeek && selectedIds.length > 0 && visiblePersonMembers.length > 0

  const commonLoading = commonState.status === 'loading'
  const commonData = commonState.status === 'ready' ? commonState.data : null
  const exactResults = commonData?.exactResults ?? []
  const alternativeClusters = commonData?.alternativeClusters ?? []
  const responseZone = resolveTimeZone(commonData?.timezone ?? accountZone)
  const totalParticipants = commonData?.participantCount ?? selectedIds.length
  const hasRequired = requiredIds.length > 0
  const isInvalidRosterError =
    commonState.status === 'error' &&
    (commonState.errorCode === 'INVALID_INPUT' || commonState.errorCode === 'RESOURCE_NOT_FOUND')

  return (
    <section
      aria-labelledby={HEADING_ID}
      aria-busy={mode === 'common' ? commonLoading : personLoading}
      className="mt-6 rounded-xl border border-border bg-card p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id={HEADING_ID} className="text-lg font-semibold text-foreground">
            Lịch rảnh & tìm giờ chung
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Múi giờ tài khoản: <span className="font-medium text-foreground">{accountZone}</span>
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Chế độ xem lịch nhóm"
          className="inline-flex rounded-lg border border-border bg-muted p-1"
        >
          <button
            id={tabCommonId}
            type="button"
            role="tab"
            aria-selected={mode === 'common'}
            aria-controls={panelCommonId}
            tabIndex={mode === 'common' ? 0 : -1}
            onClick={() => setMode('common')}
            onKeyDown={(e) => handleTabKeyDown(e, 'common')}
            className={cn(
              'inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              mode === 'common'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <CalendarClock aria-hidden="true" className="size-4" />
            Tìm giờ chung
          </button>
          <button
            id={tabPersonId}
            type="button"
            role="tab"
            aria-selected={mode === 'person'}
            aria-controls={panelPersonId}
            tabIndex={mode === 'person' ? 0 : -1}
            onClick={() => setMode('person')}
            onKeyDown={(e) => handleTabKeyDown(e, 'person')}
            className={cn(
              'inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              mode === 'person'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Users aria-hidden="true" className="size-4" />
            Theo từng người
          </button>
        </div>
      </div>

      <div className="mt-4">
        <ParticipantPicker
          members={activeMembers}
          myUserId={myUserId}
          selectedIds={selectedIds}
          onChange={handleSelectionChange}
          requiredIds={mode === 'common' ? requiredIds : undefined}
          onRequiredChange={mode === 'common' ? handleRequiredChange : undefined}
          disabled={commonLoading}
          errorMessage={validationErrors.participantIds}
        />
      </div>

      {mode === 'common' ? (
        <div id={panelCommonId} role="tabpanel" aria-labelledby={tabCommonId} className="mt-5">
          <form
            onSubmit={handleCommonSubmit}
            noValidate
            className="space-y-4 rounded-lg border border-border bg-muted/30 p-4"
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor={startDateId} className="block text-sm font-medium text-foreground">
                  Từ ngày
                </label>
                <Input
                  id={startDateId}
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value)
                    handleFieldEdit('startDate')
                    handleFieldEdit('endDate')
                  }}
                  aria-invalid={Boolean(validationErrors.startDate)}
                  className="mt-1.5"
                />
                {validationErrors.startDate && (
                  <p role="alert" className="mt-1 text-xs text-destructive">
                    {validationErrors.startDate}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor={endDateId} className="block text-sm font-medium text-foreground">
                  Đến ngày (tối đa {MAX_COMMON_DAYS} ngày)
                </label>
                <Input
                  id={endDateId}
                  type="date"
                  value={endDate}
                  onChange={(e) => {
                    setEndDate(e.target.value)
                    handleFieldEdit('endDate')
                  }}
                  aria-invalid={Boolean(validationErrors.endDate)}
                  className="mt-1.5"
                />
                {validationErrors.endDate && (
                  <p role="alert" className="mt-1 text-xs text-destructive">
                    {validationErrors.endDate}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor={durationId} className="block text-sm font-medium text-foreground">
                  Thời lượng (phút)
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <Input
                    id={durationId}
                    type="number"
                    min={MIN_COMMON_DURATION_MINUTES}
                    max={MAX_COMMON_DURATION_MINUTES}
                    step={5}
                    value={durationInput}
                    onChange={(e) => {
                      setDurationInput(e.target.value)
                      handleFieldEdit('durationMinutes')
                    }}
                    aria-invalid={Boolean(validationErrors.durationMinutes)}
                    className="w-24"
                  />
                  <div className="flex gap-1.5">
                    {DURATION_PRESETS.map((preset) => (
                      <Button
                        key={preset}
                        type="button"
                        variant={durationInput === String(preset) ? 'default' : 'outline'}
                        size="sm"
                        aria-pressed={durationInput === String(preset)}
                        onClick={() => {
                          setDurationInput(String(preset))
                          handleFieldEdit('durationMinutes')
                        }}
                        className="h-9"
                      >
                        {preset} phút
                      </Button>
                    ))}
                  </div>
                </div>
                {validationErrors.durationMinutes && (
                  <p role="alert" className="mt-1 text-xs text-destructive">
                    {validationErrors.durationMinutes}
                  </p>
                )}
              </div>

              <div className="flex items-end">
                <Button
                  type="submit"
                  disabled={commonLoading || selectedIds.length === 0}
                  className="h-10 w-full"
                >
                  <Search aria-hidden="true" className="size-4" />
                  {commonLoading ? 'Đang tìm…' : 'Tìm giờ chung'}
                </Button>
              </div>
            </div>

            <div className="grid gap-4 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor={preferredDateId}
                  className="block text-xs font-medium text-muted-foreground"
                >
                  Ngày ưu tiên (tùy chọn)
                </label>
                <Input
                  id={preferredDateId}
                  type="date"
                  value={preferredDate}
                  onChange={(e) => {
                    setPreferredDate(e.target.value)
                    handleFieldEdit('preferredDate')
                  }}
                  aria-invalid={Boolean(validationErrors.preferredDate)}
                  className="mt-1"
                />
                {validationErrors.preferredDate && (
                  <p role="alert" className="mt-1 text-xs text-destructive">
                    {validationErrors.preferredDate}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor={preferredTimeId}
                  className="block text-xs font-medium text-muted-foreground"
                >
                  Giờ ưu tiên (tùy chọn, kiểm tra đúng giờ)
                </label>
                <Input
                  id={preferredTimeId}
                  type="time"
                  value={preferredTime}
                  onChange={(e) => {
                    setPreferredTime(e.target.value)
                    handleFieldEdit('preferredTime')
                  }}
                  aria-invalid={Boolean(validationErrors.preferredTime)}
                  className="mt-1"
                />
                {validationErrors.preferredTime && (
                  <p role="alert" className="mt-1 text-xs text-destructive">
                    {validationErrors.preferredTime}
                  </p>
                )}
              </div>

              <div className="flex flex-col justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  Khung giờ hằng ngày ({dailyWindows.length})
                </span>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={addDailyWindow}>
                    <Plus aria-hidden="true" className="size-3.5" />
                    Thêm khung giờ
                  </Button>
                  {includeOutsideWindows && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setIncludeOutsideWindows(false)
                        handleFieldEdit('includeOutsideWindows')
                      }}
                    >
                      Thu hẹp về khung giờ đã chọn
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {dailyWindows.length > 0 && (
              <div className="space-y-2">
                {dailyWindows.map((w, idx) => (
                  <div key={idx} className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">Khung #{idx + 1}:</span>
                    <Input
                      type="time"
                      aria-label={`Giờ bắt đầu khung ${idx + 1}`}
                      value={w.start}
                      onChange={(e) => updateDailyWindow(idx, { start: e.target.value })}
                      className="w-32"
                    />
                    <span className="text-xs text-muted-foreground">đến</span>
                    <Input
                      type="time"
                      aria-label={`Giờ kết thúc khung ${idx + 1}`}
                      value={w.end}
                      onChange={(e) => updateDailyWindow(idx, { end: e.target.value })}
                      className="w-32"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Xóa khung giờ ${idx + 1}`}
                      onClick={() => removeDailyWindow(idx)}
                    >
                      <Trash2 aria-hidden="true" className="size-4 text-destructive" />
                    </Button>
                  </div>
                ))}
                {validationErrors.dailyWindows && (
                  <p role="alert" className="text-xs text-destructive">
                    {validationErrors.dailyWindows}
                  </p>
                )}
              </div>
            )}
          </form>

          {createdBanner && (
            <div
              role="status"
              className="mt-4 rounded-md border border-success-border bg-success-soft p-3 text-sm text-success-soft-foreground"
            >
              {createdBanner}
            </div>
          )}

          {commonState.status === 'error' && (
            <div
              role="alert"
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
            >
              <p>{commonErrorText(commonState)}</p>
              <div className="flex flex-wrap gap-2">
                {isInvalidRosterError && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void reloadGroup()}
                  >
                    <RefreshCw aria-hidden="true" className="size-4" />
                    Tải lại danh sách thành viên
                  </Button>
                )}
                {commonState.searchedParams && commonState.errorCode !== 'FORBIDDEN' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (commonState.searchedParams) {
                        void searchCommonTimes(commonState.searchedParams)
                      }
                    }}
                  >
                    <RefreshCw aria-hidden="true" className="size-4" />
                    Thử lại
                  </Button>
                )}
              </div>
            </div>
          )}

          {commonState.status === 'idle' && (
            <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Chọn thành viên, khoảng ngày (mặc định 7 ngày, tối đa {MAX_COMMON_DAYS} ngày) và thời
              lượng, sau đó nhấn{' '}
              <strong className="font-medium text-foreground">Tìm giờ chung</strong>.
            </p>
          )}

          {commonLoading && (
            <p className="mt-4 rounded-md border border-border p-6 text-center text-sm text-muted-foreground">
              Đang tìm khung giờ chung phù hợp…
            </p>
          )}

          {commonData && (
            <div className="mt-5 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  Múi giờ kết quả: <strong className="text-foreground">{responseZone}</strong>
                </span>
                {includeOutsideWindows && (
                  <Badge variant="proposed">Đang mở rộng tìm ngoài khung giờ hằng ngày</Badge>
                )}
              </div>

              {/* Section 1: Giờ bạn chọn (exactResults) */}
              {exactResults.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold text-foreground">
                      Giờ bạn chọn ({exactResults.length}/{commonData.exactTotal})
                    </h3>
                  </div>

                  <ul className="space-y-3">
                    {exactResults.map((exact, idx) => {
                      const dateKey = `${exact.date ?? idx}`
                      const status = exact.timeStatus ?? 'VALID'
                      const occurrences = exact.occurrences ?? []
                      const isInvalidTime = status === 'NONEXISTENT' || status === 'EXCEEDS_RANGE'
                      const isAmbiguous = status === 'AMBIGUOUS'
                      const chosenOccType = selectedOccByDate[dateKey] ?? occurrences[0]?.occurrence
                      const activeOcc =
                        occurrences.find((o) => o.occurrence === chosenOccType) ?? occurrences[0]
                      const expanded = Boolean(expandedKeys[`exact-${dateKey}`])

                      const availCount = activeOcc?.availableCount ?? exact.availableCount ?? 0
                      const satisfiesReq =
                        activeOcc?.satisfiesRequired ?? exact.satisfiesRequired ?? false
                      const participants = activeOcc?.participants ?? []

                      return (
                        <li
                          key={dateKey}
                          className="rounded-lg border border-border bg-background p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <Clock aria-hidden="true" className="size-4 text-primary" />
                                <span className="font-semibold text-foreground">
                                  {exact.date ? dayName(exact.date) : '—'} ·{' '}
                                  {exact.localTime ?? '—'}
                                </span>
                                {isAmbiguous && (
                                  <Badge variant="proposed">Giờ lặp lại (chọn lần xuất hiện)</Badge>
                                )}
                              </div>

                              {status === 'NONEXISTENT' && (
                                <p className="flex items-center gap-1.5 text-xs text-destructive">
                                  <AlertCircle aria-hidden="true" className="size-3.5" />
                                  Giờ này không tồn tại ngày này (bước nhảy DST). Không thể chọn.
                                </p>
                              )}
                              {status === 'EXCEEDS_RANGE' && (
                                <p className="flex items-center gap-1.5 text-xs text-destructive">
                                  <AlertCircle aria-hidden="true" className="size-3.5" />
                                  Khung giờ vượt quá cuối khoảng tìm kiếm. Không thể chọn.
                                </p>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant={availCount > 0 ? 'confirmed' : 'neutral'}>
                                {availCount}/{totalParticipants} có thể tham gia
                              </Badge>
                              {hasRequired && (
                                <Badge variant={satisfiesReq ? 'confirmed' : 'proposed'}>
                                  {satisfiesReq ? 'Đủ người bắt buộc' : 'Thiếu người bắt buộc'}
                                </Badge>
                              )}
                              {!isInvalidTime &&
                                activeOcc?.startAt &&
                                activeOcc?.endAt &&
                                isLeader && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    onClick={() =>
                                      openCreateDialog({
                                        startAt: activeOcc.startAt!,
                                        endAt: activeOcc.endAt!,
                                        inviteeIds: [...selectedIds],
                                        expectedAvailability: toExpectedParticipants(participants),
                                        label: isAmbiguous
                                          ? formatOccurrenceBadge(
                                              exact.localTime,
                                              activeOcc.utcOffset,
                                              activeOcc.occurrence,
                                            )
                                          : undefined,
                                      })
                                    }
                                  >
                                    <CalendarPlus aria-hidden="true" className="size-4" />
                                    Tạo lịch chung
                                  </Button>
                                )}
                              {!isInvalidTime && participants.length > 0 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  aria-expanded={expanded}
                                  onClick={() => toggleExpanded(`exact-${dateKey}`)}
                                >
                                  {expanded ? (
                                    <ChevronUp aria-hidden="true" className="size-4" />
                                  ) : (
                                    <ChevronDown aria-hidden="true" className="size-4" />
                                  )}
                                  Chi tiết
                                </Button>
                              )}
                            </div>
                          </div>

                          {isAmbiguous && occurrences.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {occurrences.map((occ) => {
                                const isChosen = occ.occurrence === activeOcc?.occurrence
                                return (
                                  <button
                                    key={occ.startAt ?? occ.occurrence}
                                    type="button"
                                    aria-pressed={isChosen}
                                    onClick={() => {
                                      if (occ.occurrence) {
                                        setSelectedOccByDate((prev) => ({
                                          ...prev,
                                          [dateKey]: occ.occurrence!,
                                        }))
                                      }
                                    }}
                                    className={cn(
                                      'cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                      isChosen
                                        ? 'border-primary bg-accent text-accent-foreground'
                                        : 'border-border bg-card text-foreground hover:bg-muted',
                                    )}
                                  >
                                    {formatOccurrenceBadge(
                                      exact.localTime,
                                      occ.utcOffset,
                                      occ.occurrence,
                                    )}{' '}
                                    · {occ.availableCount ?? 0}/{totalParticipants}
                                  </button>
                                )
                              })}
                            </div>
                          )}

                          {expanded && !isInvalidTime && (
                            <ul className="mt-3 grid gap-2 border-t border-border pt-3 sm:grid-cols-2">
                              {participants.map((p, pIdx) => (
                                <li
                                  key={p.userId ?? `ep-${pIdx}`}
                                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm"
                                >
                                  <span className="truncate font-medium text-foreground">
                                    {nameOf(p.userId)}
                                  </span>
                                  <Badge variant={participantStatusVariant(p.status)}>
                                    {participantStatusLabel(p.status)}
                                  </Badge>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      )
                    })}
                  </ul>

                  {exactResults.length < commonData.exactTotal && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={commonState.loadingMore !== null}
                      onClick={() => void loadMoreCommonTimes('exact')}
                    >
                      {commonState.loadingMore === 'exact' ? 'Đang tải…' : 'Xem thêm'}
                    </Button>
                  )}
                </div>
              )}

              {/* Section 2: Giờ thay thế (alternativeClusters) */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-foreground">
                    Giờ thay thế ({alternativeClusters.length}/{commonData.alternativeTotal})
                  </h3>
                  {!includeOutsideWindows && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleExpandOutsideWindows}
                    >
                      Xem các giờ gần đó
                    </Button>
                  )}
                </div>

                {alternativeClusters.length === 0 ? (
                  <p className="rounded-md border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
                    Không có khung giờ thay thế phù hợp trong bộ lọc hiện tại.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {alternativeClusters.map((cluster, idx) => {
                      const clusterKey = `alt-${cluster.startAt ?? idx}-${idx}`
                      const expanded = Boolean(expandedKeys[clusterKey])
                      const formatted = formatSlotRange(
                        cluster.startAt,
                        cluster.endAt,
                        responseZone,
                      )
                      const availCount = cluster.availableCount ?? 0
                      const participants = cluster.participants ?? []
                      const times = cluster.times ?? []

                      return (
                        <li
                          key={clusterKey}
                          className="rounded-lg border border-border bg-background p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Clock aria-hidden="true" className="size-4 text-primary" />
                                <span className="font-semibold text-foreground">
                                  {formatted.timeRange}
                                </span>
                                <span className="text-sm text-muted-foreground">
                                  · {formatted.dateLabel}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant={availCount > 0 ? 'confirmed' : 'neutral'}>
                                {availCount}/{totalParticipants} có thể tham gia
                              </Badge>
                              {hasRequired && (
                                <Badge
                                  variant={cluster.satisfiesRequired ? 'confirmed' : 'proposed'}
                                >
                                  {cluster.satisfiesRequired
                                    ? 'Đủ người bắt buộc'
                                    : 'Thiếu người bắt buộc'}
                                </Badge>
                              )}
                              {isLeader && cluster.startAt && cluster.endAt && (
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() =>
                                    openCreateDialog({
                                      startAt: cluster.startAt!,
                                      endAt: cluster.endAt!,
                                      inviteeIds: [...selectedIds],
                                      expectedAvailability: toExpectedParticipants(participants),
                                    })
                                  }
                                >
                                  <CalendarPlus aria-hidden="true" className="size-4" />
                                  Tạo lịch chung
                                </Button>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-expanded={expanded}
                                onClick={() => toggleExpanded(clusterKey)}
                              >
                                {expanded ? (
                                  <ChevronUp aria-hidden="true" className="size-4" />
                                ) : (
                                  <ChevronDown aria-hidden="true" className="size-4" />
                                )}
                                Chi tiết
                              </Button>
                            </div>
                          </div>

                          {expanded && (
                            <div className="mt-3 space-y-3 border-t border-border pt-3">
                              {times.length > 0 && (
                                <div>
                                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                                    Các mốc giờ trong cụm ({times.length}):
                                  </p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {times.map((t, tIdx) => {
                                      const tFmt = formatSlotRange(t.startAt, t.endAt, responseZone)
                                      return (
                                        <Button
                                          key={t.startAt ?? `t-${tIdx}`}
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          disabled={!isLeader || !t.startAt || !t.endAt}
                                          onClick={() => {
                                            if (t.startAt && t.endAt) {
                                              openCreateDialog({
                                                startAt: t.startAt,
                                                endAt: t.endAt,
                                                inviteeIds: [...selectedIds],
                                                expectedAvailability:
                                                  toExpectedParticipants(participants),
                                              })
                                            }
                                          }}
                                          className="h-8 text-xs"
                                        >
                                          {tFmt.timeRange}
                                          {t.utcOffset ? ` (UTC${t.utcOffset})` : ''}
                                        </Button>
                                      )
                                    })}
                                  </div>
                                </div>
                              )}

                              <ul className="grid gap-2 sm:grid-cols-2">
                                {participants.map((p, pIdx) => (
                                  <li
                                    key={p.userId ?? `ap-${pIdx}`}
                                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm"
                                  >
                                    <span className="truncate font-medium text-foreground">
                                      {nameOf(p.userId)}
                                    </span>
                                    <Badge variant={participantStatusVariant(p.status)}>
                                      {participantStatusLabel(p.status)}
                                    </Badge>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}

                {alternativeClusters.length < commonData.alternativeTotal && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={commonState.loadingMore !== null}
                    onClick={() => void loadMoreCommonTimes('alternative')}
                  >
                    {commonState.loadingMore === 'alternative' ? 'Đang tải…' : 'Xem thêm'}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div id={panelPersonId} role="tabpanel" aria-labelledby={tabPersonId} className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Tuần {hasWeek ? weekLabel(weekStart) : '…'} · Múi giờ {timeZone}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-10"
                aria-label="Tuần trước"
                onClick={() => {
                  setSelectedDay(null)
                  moveWeek(-1)
                }}
              >
                <ChevronLeft aria-hidden="true" />
                <span className="hidden sm:inline">Tuần trước</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-10"
                onClick={() => {
                  setSelectedDay(null)
                  showWeekOf(new Date())
                }}
              >
                Tuần này
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-10"
                aria-label="Tuần sau"
                onClick={() => {
                  setSelectedDay(null)
                  moveWeek(1)
                }}
              >
                <span className="hidden sm:inline">Tuần sau</span>
                <ChevronRight aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-10"
                disabled={personLoading}
                onClick={reloadAvailability}
              >
                <RefreshCw aria-hidden="true" />
                Tải lại
              </Button>
            </div>
          </div>

          {personState.status === 'error' && (
            <div
              role="alert"
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
            >
              <p>{personErrorText(personState)}</p>
              {personState.errorCode === 'OTHER' && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-10"
                  onClick={reloadAvailability}
                >
                  <RefreshCw aria-hidden="true" />
                  Thử lại
                </Button>
              )}
            </div>
          )}

          {selectedIds.length === 0 ? (
            <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Vui lòng chọn ít nhất 1 thành viên để xem lịch bận theo từng người.
            </p>
          ) : personLoading && !showGrid ? (
            <p className="mt-4 rounded-md border border-border p-6 text-center text-sm text-muted-foreground">
              Đang tải lịch bận/rảnh…
            </p>
          ) : personState.status === 'ready' && visiblePersonMembers.length === 0 ? (
            <p className="mt-4 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Không có dữ liệu lịch bận cho các thành viên đã chọn.
            </p>
          ) : null}

          {showGrid && (
            <>
              <div className="mt-4 rounded-lg border border-border bg-muted/30 p-3">
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  Tổng quan tuần — chọn một ngày để xem giờ bận chi tiết:
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                  {days.map((day, dayIndex) => {
                    const dayStart = bounds[dayIndex]
                    const dayEnd = bounds[dayIndex + 1] ?? dayStartMs(addDays(day, 1), timeZone)
                    const busyMemberCount = visiblePersonMembers.filter(
                      (m) => daySegments(m.busy, dayStart, dayEnd).length > 0,
                    ).length
                    const isSelected = selectedDay === day

                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedDay(isSelected ? null : day)}
                        className={cn(
                          'flex cursor-pointer flex-col items-start rounded-md border px-2.5 py-2 text-left text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                          isSelected
                            ? 'border-primary bg-accent text-accent-foreground'
                            : 'border-border bg-card text-foreground hover:bg-muted',
                        )}
                      >
                        <span className="font-semibold">{dayLabel(day)}</span>
                        <span className="mt-0.5 text-muted-foreground">
                          {busyMemberCount > 0
                            ? `${busyMemberCount} người bận`
                            : 'Chưa có lịch bận'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="mt-4 hidden overflow-x-auto md:block">
                <div className="mb-1 flex items-center justify-end gap-4 text-xs text-muted-foreground">
                  <span>Trục giờ mỗi ô ngày: 00:00 · 06:00 · 12:00 · 18:00 · 24:00</span>
                </div>
                <table className="w-full min-w-[44rem] border-separate border-spacing-y-2 text-sm">
                  <caption className="sr-only">
                    Lịch bận theo từng thành viên, tuần {weekLabel(weekStart)}, múi giờ {timeZone}.
                    Mỗi ô là một ngày từ 00:00 đến 24:00.
                  </caption>
                  <thead>
                    <tr>
                      <th
                        scope="col"
                        className="w-44 pr-3 text-left font-medium text-muted-foreground"
                      >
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
                    {visiblePersonMembers.map((member, index) => {
                      const hasAnyBusy = (member.busy ?? []).length > 0
                      return (
                        <tr key={member.userId ?? `row-${index}`}>
                          <th
                            scope="row"
                            className="max-w-44 pr-3 text-left font-medium text-foreground"
                          >
                            <span className="block truncate">{nameOf(member.userId)}</span>
                            {!hasAnyBusy && (
                              <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                                Không có lịch bận được ghi nhận
                              </span>
                            )}
                          </th>
                          {days.map((day, dayIndex) => {
                            const dayStart = bounds[dayIndex]
                            const dayEnd =
                              bounds[dayIndex + 1] ?? dayStartMs(addDays(day, 1), timeZone)
                            const segments = daySegments(member.busy, dayStart, dayEnd)
                            const text = describeDay(segments, dayEnd, timeZone)
                            const isDaySelected = selectedDay === day

                            return (
                              <td key={day} className="px-1 align-middle">
                                <button
                                  type="button"
                                  title={`${nameOf(member.userId)} · ${dayName(day)}: ${text}`}
                                  aria-label={`${nameOf(member.userId)}, ${dayName(day)}: ${text}. Nhấn để xem chi tiết.`}
                                  aria-pressed={isDaySelected}
                                  onClick={() => setSelectedDay(isDaySelected ? null : day)}
                                  className={cn(
                                    'relative block h-8 w-full cursor-pointer overflow-hidden rounded-md border bg-background transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                    isDaySelected
                                      ? 'border-primary ring-1 ring-primary/40'
                                      : 'border-border hover:border-foreground/50',
                                  )}
                                >
                                  {segments.map((segment) => (
                                    <span
                                      key={segment.startMs}
                                      aria-hidden="true"
                                      className="absolute inset-y-0 bg-primary"
                                      style={{
                                        left: `${segment.left}%`,
                                        width: `${segment.width}%`,
                                      }}
                                    />
                                  ))}
                                </button>
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 space-y-3 md:hidden">
                {visiblePersonMembers.map((member, index) => {
                  const busyDays = days
                    .map((day, dayIndex) => {
                      const dayStart = bounds[dayIndex]
                      const dayEnd = bounds[dayIndex + 1] ?? dayStartMs(addDays(day, 1), timeZone)
                      return {
                        day,
                        ranges: dayBusyRanges(member.busy, dayStart, dayEnd, timeZone),
                      }
                    })
                    .filter((entry) => entry.ranges.length > 0)

                  return (
                    <div
                      key={member.userId ?? `mobile-row-${index}`}
                      className="rounded-lg border border-border bg-background p-4"
                    >
                      <h3 className="font-medium text-foreground">{nameOf(member.userId)}</h3>
                      {busyDays.length === 0 ? (
                        <p className="mt-2 text-sm text-muted-foreground">
                          Không có lịch bận được ghi nhận
                        </p>
                      ) : (
                        <ul className="mt-2 space-y-1.5 text-sm">
                          {busyDays.map((entry) => (
                            <li key={entry.day} className="flex flex-wrap justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedDay(entry.day)}
                                className="cursor-pointer font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                              >
                                {dayLabel(entry.day)}
                              </button>
                              <span className="text-muted-foreground">
                                {entry.ranges.join(', ')}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )
                })}
              </div>

              {selectedDay && days.includes(selectedDay) && (
                <div
                  role="region"
                  aria-label={`Chi tiết lịch bận ngày ${dayName(selectedDay)}`}
                  className="mt-4 rounded-lg border border-primary/40 bg-accent/30 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      Lịch bận ngày {dayName(selectedDay)} ({timeZone})
                    </h3>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label="Đóng chi tiết ngày"
                      onClick={() => setSelectedDay(null)}
                      className="h-8 px-2"
                    >
                      <X aria-hidden="true" className="size-4" />
                      Đóng
                    </Button>
                  </div>
                  <ul className="mt-3 space-y-2 text-sm">
                    {visiblePersonMembers.map((member, index) => {
                      const dayIdx = days.indexOf(selectedDay)
                      const dayStart = bounds[dayIdx]
                      const dayEnd =
                        bounds[dayIdx + 1] ?? dayStartMs(addDays(selectedDay, 1), timeZone)
                      const ranges = dayBusyRanges(member.busy, dayStart, dayEnd, timeZone)
                      return (
                        <li
                          key={member.userId ?? `detail-${index}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2"
                        >
                          <span className="font-medium text-foreground">
                            {nameOf(member.userId)}
                          </span>
                          <span className="text-muted-foreground">
                            {ranges.length > 0
                              ? ranges.join(', ')
                              : 'Không có lịch bận được ghi nhận'}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-4 border-t border-border pt-4 text-xs text-muted-foreground">
        {mode === 'person' && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block size-3 rounded-sm bg-primary" />
              Đã ghi nhận bận
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block size-3 rounded-sm border border-border bg-background"
              />
              Chưa ghi nhận bận
            </span>
          </>
        )}
        <span className="inline-flex items-center gap-1.5">
          <Lock aria-hidden="true" className="size-3.5 shrink-0" />
          Chỉ hiển thị trạng thái công khai, không chia sẻ tiêu đề, ghi chú hay chi tiết lịch cá
          nhân.
        </span>
      </div>

      <CreateGroupEventDialog
        key={createSlot ? `${createSlot.startAt}-${createSlot.endAt}-${createOpen}` : 'closed'}
        open={createOpen}
        onOpenChange={setCreateOpen}
        groupId={groupId}
        members={members}
        myUserId={myUserId}
        accountZone={accountZone}
        initialSlot={createSlot}
        onCreated={(event) => {
          setCreatedBanner(`Đã tạo lịch chung «${event.title ?? 'Sự kiện nhóm'}».`)
        }}
      />
    </section>
  )
}
