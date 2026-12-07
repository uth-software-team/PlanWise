import i18n from 'i18next'
import { fromZonedLocalInput, isValidTimeZone, toZonedLocalInput } from '@/lib/zoned-time'

import type {
  BusyInterval,
  CommonTimesRequest,
  DailyWindow,
  MemberAvailabilityStatus,
} from './api/availabilityApi'
import type { GroupMember } from './api/groupsApi'

/**
 * Week and day math for the group BUSY/FREE grid (flow 6) in the account's IANA time zone (`zoned-time.ts`,
 * `Intl` only), like `/ai` and fixed events; the browser's own zone is never used. A day is a civil date
 * (`YYYY-MM-DD`) of that zone; a week is [Monday 00:00, next Monday 00:00) there, so a DST day keeps its real length.
 */

/** Fallback when the account has no valid zone, like the backend. */
export const DEFAULT_TIME_ZONE = 'Asia/Ho_Chi_Minh'

/** A calendar day of the account zone, `YYYY-MM-DD`. */
export type CivilDate = string

/** The account zone if valid, else the default. */
export function resolveTimeZone(zone: string | null | undefined): string {
  return zone && isValidTimeZone(zone) ? zone : DEFAULT_TIME_ZONE
}

function partsOf(day: CivilDate): [number, number, number] {
  const [y, m, d] = day.split('-').map(Number)
  return [y, m, d]
}

function utcOf(day: CivilDate): Date {
  const [y, m, d] = partsOf(day)
  return new Date(Date.UTC(y, m - 1, d))
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** The civil date of an instant in the zone. */
export function civilDateOf(epochMs: number, timeZone: string = DEFAULT_TIME_ZONE): CivilDate {
  return toZonedLocalInput(new Date(epochMs).toISOString(), resolveTimeZone(timeZone)).slice(0, 10)
}

/** `day` moved by `days` calendar days. */
export function addDays(day: CivilDate, days: number): CivilDate {
  const date = utcOf(day)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** Monday of the week (in the zone) that contains the instant. */
export function startOfWeek(at: Date | number, timeZone: string = DEFAULT_TIME_ZONE): CivilDate {
  const day = civilDateOf(typeof at === 'number' ? at : at.getTime(), timeZone)
  const weekday = utcOf(day).getUTCDay()
  return addDays(day, weekday === 0 ? -6 : 1 - weekday)
}

/**
 * The instant the day starts in the zone (00:00). If a DST change skips midnight, the first wall-clock quarter hour
 * that exists that morning is used.
 */
export function dayStartMs(day: CivilDate, timeZone: string = DEFAULT_TIME_ZONE): number {
  const zone = resolveTimeZone(timeZone)
  for (let minutes = 0; minutes < 240; minutes += 15) {
    const local = `${day}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
    const iso = fromZonedLocalInput(local, zone)
    if (iso) return Date.parse(iso)
  }
  return utcOf(day).getTime()
}

/** The 8 boundaries of the week (ms): Monday 00:00 … next Monday 00:00 in the zone. */
export function weekBoundaries(
  weekStart: CivilDate,
  timeZone: string = DEFAULT_TIME_ZONE,
): number[] {
  return Array.from({ length: 8 }, (_, index) => dayStartMs(addDays(weekStart, index), timeZone))
}

/** Query window of the week, sent as ISO instants: [Monday 00:00, next Monday 00:00) in the zone. */
export function weekWindow(
  weekStart: CivilDate,
  timeZone: string = DEFAULT_TIME_ZONE,
): { start: string; end: string } {
  return {
    start: new Date(dayStartMs(weekStart, timeZone)).toISOString(),
    end: new Date(dayStartMs(addDays(weekStart, 7), timeZone)).toISOString(),
  }
}

/** A busy part of one day: instants plus its position in the day bar (percent). */
export type DaySegment = { startMs: number; endMs: number; left: number; width: number }

/**
 * The parts of `busy` inside [dayStart, dayEnd) (ms), clipped and in order. Intervals with an unreadable or empty
 * range are skipped.
 */
export function daySegments(
  busy: readonly BusyInterval[] | undefined,
  dayStart: number,
  dayEnd: number,
): DaySegment[] {
  const length = dayEnd - dayStart
  if (!(length > 0)) return []
  const segments: DaySegment[] = []
  for (const interval of busy ?? []) {
    const start = Date.parse(interval.startAt ?? '')
    const end = Date.parse(interval.endAt ?? '')
    if (Number.isNaN(start) || Number.isNaN(end) || start >= end) continue
    const clippedStart = Math.max(start, dayStart)
    const clippedEnd = Math.min(end, dayEnd)
    if (clippedStart >= clippedEnd) continue
    segments.push({
      startMs: clippedStart,
      endMs: clippedEnd,
      left: ((clippedStart - dayStart) / length) * 100,
      width: ((clippedEnd - clippedStart) / length) * 100,
    })
  }
  return segments.sort((a, b) => a.startMs - b.startMs)
}

/** "HH:mm" in the zone; the end of the day (`dayEnd`) is shown as "24:00". */
export function timeOf(ms: number, timeZone: string = DEFAULT_TIME_ZONE, dayEnd?: number): string {
  if (dayEnd !== undefined && ms === dayEnd) return '24:00'
  return toZonedLocalInput(new Date(ms).toISOString(), resolveTimeZone(timeZone)).slice(11, 16)
}

/** Text of one day cell, for screen readers and the tooltip: only times, never any detail. */
export function describeDay(
  segments: readonly DaySegment[],
  dayEnd: number,
  timeZone: string = DEFAULT_TIME_ZONE,
): string {
  if (segments.length === 0) return i18n.t('availability.ranh')
  const ranges = segments.map(
    (segment) => `${timeOf(segment.startMs, timeZone)}–${timeOf(segment.endMs, timeZone, dayEnd)}`,
  )
  return i18n.t('groupsAvailability.busy', { ranges: ranges.join(', ') })
}

/** Column header of a day: "T2 30/11". */
export function dayLabel(day: CivilDate): string {
  const [, m, d] = partsOf(day)
  return `${i18n.t(`schedule.weekday.${utcOf(day).getUTCDay()}`)} ${pad(d)}/${pad(m)}`
}

/** Full name of a day for screen readers: "Thứ Hai 30/11/2026". */
export function dayName(day: CivilDate): string {
  const [y, m, d] = partsOf(day)
  return `${i18n.t(`groupsAvailability.dayName.${utcOf(day).getUTCDay()}`)} ${pad(d)}/${pad(m)}/${y}`
}

/** "30/11 – 06/12/2026" (the last day of the week is Sunday). */
export function weekLabel(weekStart: CivilDate): string {
  const [, m, d] = partsOf(weekStart)
  const [ly, lm, ld] = partsOf(addDays(weekStart, 6))
  return `${pad(d)}/${pad(m)} – ${pad(ld)}/${pad(lm)}/${ly}`
}

/** Exact busy HH:mm–HH:mm ranges inside [dayStart, dayEnd) in `timeZone`. */
export function dayBusyRanges(
  busy: readonly BusyInterval[] | undefined,
  dayStart: number,
  dayEnd: number,
  timeZone: string = DEFAULT_TIME_ZONE,
): string[] {
  return daySegments(busy, dayStart, dayEnd).map(
    (segment) => `${timeOf(segment.startMs, timeZone)}–${timeOf(segment.endMs, timeZone, dayEnd)}`,
  )
}

const CIVIL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isValidCivilDate(value: string): boolean {
  if (!CIVIL_DATE_RE.test(value)) return false
  const [y, m, d] = partsOf(value)
  const utc = new Date(Date.UTC(y, m - 1, d))
  return utc.getUTCFullYear() === y && utc.getUTCMonth() === m - 1 && utc.getUTCDate() === d
}

/** Calendar day difference (end - start); returns NaN if either date is invalid. */
export function diffCalendarDays(startDate: CivilDate, endDate: CivilDate): number {
  if (!isValidCivilDate(startDate) || !isValidCivilDate(endDate)) return Number.NaN
  return Math.round((utcOf(endDate).getTime() - utcOf(startDate).getTime()) / 86_400_000)
}

/** ACTIVE members with a numeric userId, preserving roster order. */
export function activeMembersOf(members: readonly GroupMember[]): GroupMember[] {
  return members.filter(
    (member) =>
      typeof member.userId === 'number' &&
      (member.status === undefined || member.status === 'ACTIVE'),
  )
}

/**
 * Reconciles selected participant IDs when the group, account, or roster changes.
 * On group/account switch (`resetToAll = true`), selects every active member; on roster updates,
 * keeps previously selected IDs that remain active in the group.
 */
export function reconcileSelectedParticipantIds(
  prevSelected: readonly number[],
  members: readonly GroupMember[],
  resetToAll: boolean,
): number[] {
  const activeIds = activeMembersOf(members).map((member) => member.userId as number)
  if (resetToAll) return activeIds
  const activeSet = new Set(activeIds)
  return prevSelected.filter((id, index, all) => activeSet.has(id) && all.indexOf(id) === index)
}

/** Filters active members by name or partial email (case-insensitive). */
export function filterParticipants(members: readonly GroupMember[], query: string): GroupMember[] {
  const needle = query.trim().toLowerCase()
  const active = activeMembersOf(members)
  if (!needle) return active
  return active.filter((member) => {
    const name = (member.fullName ?? '').toLowerCase()
    const email = (member.email ?? '').toLowerCase()
    return name.includes(needle) || email.includes(needle)
  })
}

export const MIN_COMMON_DURATION_MINUTES = 15
export const MAX_COMMON_DURATION_MINUTES = 480
export const MAX_COMMON_DAYS = 30
export const DEFAULT_COMMON_DAYS = 7
export const EXACT_PAGE_SIZE = 7
export const ALTERNATIVE_PAGE_SIZE = 5

const TIME_LOCAL_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isValidLocalTime(value: string): boolean {
  return TIME_LOCAL_RE.test(value)
}

/** Keeps required participant IDs that are still in `selectedIds`. */
export function reconcileRequiredParticipantIds(
  prevRequired: readonly number[],
  selectedIds: readonly number[],
): number[] {
  const selectedSet = new Set(selectedIds)
  return prevRequired.filter((id, index, all) => selectedSet.has(id) && all.indexOf(id) === index)
}

export type CommonTimesValidationResult =
  | { ok: true; value: CommonTimesRequest }
  | { ok: false; fieldErrors: Record<string, string>; message: string }

/** Validates client-side inputs for POST /v1/groups/{id}/availability/common-times. */
export function validateCommonTimesInput(input: {
  startDate: string
  endDate: string
  durationMinutes: number
  participantIds: readonly number[]
  requiredParticipantIds?: readonly number[]
  preferredDate?: string
  preferredTime?: string
  dailyWindows?: readonly DailyWindow[]
  includeOutsideWindows?: boolean
}): CommonTimesValidationResult {
  const fieldErrors: Record<string, string> = {}
  const uniqueIds = input.participantIds.filter(
    (id, index, all) => Number.isSafeInteger(id) && id > 0 && all.indexOf(id) === index,
  )
  if (uniqueIds.length === 0) {
    fieldErrors.participantIds = i18n.t('availability.vuiLongChonItNhat')
  }

  const selectedSet = new Set(uniqueIds)
  const requiredIds = (input.requiredParticipantIds ?? []).filter(
    (id, index, all) => selectedSet.has(id) && all.indexOf(id) === index,
  )

  if (!isValidCivilDate(input.startDate)) {
    fieldErrors.startDate = i18n.t('availability.ngayBatDauKhongHop')
  }
  if (!isValidCivilDate(input.endDate)) {
    fieldErrors.endDate = i18n.t('availability.ngayKetThucKhongHop')
  }

  if (!fieldErrors.startDate && !fieldErrors.endDate) {
    const span = diffCalendarDays(input.startDate, input.endDate)
    if (span < 0) {
      fieldErrors.endDate = i18n.t('availability.ngayKetThucPhaiTu')
    } else if (span + 1 > MAX_COMMON_DAYS) {
      fieldErrors.endDate = i18n.t('availability.khoangTimKiemToiDa', { MAX_COMMON_DAYS })
    }
  }

  const preferredDate = input.preferredDate?.trim() ?? ''
  if (preferredDate) {
    if (!isValidCivilDate(preferredDate)) {
      fieldErrors.preferredDate = i18n.t('availability.ngayUuTienKhongHop')
    } else if (
      !fieldErrors.startDate &&
      !fieldErrors.endDate &&
      (preferredDate < input.startDate || preferredDate > input.endDate)
    ) {
      fieldErrors.preferredDate = i18n.t('availability.ngayUuTienPhaiNam')
    }
  }

  const preferredTime = input.preferredTime?.trim() ?? ''
  if (preferredTime && !isValidLocalTime(preferredTime)) {
    fieldErrors.preferredTime = i18n.t('availability.gioUuTienKhongHop')
  }

  const dailyWindows: DailyWindow[] = []
  for (let i = 0; i < (input.dailyWindows ?? []).length; i += 1) {
    const w = input.dailyWindows![i]
    const start = w.start?.trim() ?? ''
    const end = w.end?.trim() ?? ''
    if (!start && !end) continue
    if (!isValidLocalTime(start) || !isValidLocalTime(end) || start >= end) {
      fieldErrors.dailyWindows = i18n.t('availability.khungGioHangNgayI', { i: i + 1 })
      break
    }
    dailyWindows.push({ start, end })
  }

  const duration = Number(input.durationMinutes)
  if (
    !Number.isInteger(duration) ||
    duration < MIN_COMMON_DURATION_MINUTES ||
    duration > MAX_COMMON_DURATION_MINUTES
  ) {
    fieldErrors.durationMinutes = i18n.t('availability.thoiLuongPhaiLaSo', {
      MIN_COMMON_DURATION_MINUTES,
      MAX_COMMON_DURATION_MINUTES,
    })
  }

  const firstError = Object.values(fieldErrors)[0]
  if (firstError) {
    return { ok: false, fieldErrors, message: firstError }
  }

  const value: CommonTimesRequest = {
    startDate: input.startDate,
    endDate: input.endDate,
    durationMinutes: duration,
    participantIds: uniqueIds,
  }
  if (requiredIds.length > 0) value.requiredParticipantIds = requiredIds
  if (preferredDate) value.preferredDate = preferredDate
  if (preferredTime) value.preferredTime = preferredTime
  if (dailyWindows.length > 0) value.dailyWindows = dailyWindows
  if (input.includeOutsideWindows) value.includeOutsideWindows = true

  return { ok: true, value }
}

export const PARTICIPANT_STATUS_LABEL: Record<MemberAvailabilityStatus, string> = {
  get AVAILABLE() {
    return i18n.t('availability.coTheThamGia')
  },
  get UNCONFIRMED() {
    return i18n.t('availability.chuaXacNhanDuoc')
  },
}

export function participantStatusLabel(status: string | undefined): string {
  if (!status) return PARTICIPANT_STATUS_LABEL.UNCONFIRMED
  return (
    PARTICIPANT_STATUS_LABEL[status as MemberAvailabilityStatus] ??
    PARTICIPANT_STATUS_LABEL.UNCONFIRMED
  )
}

export function participantStatusVariant(status: string | undefined): 'confirmed' | 'neutral' {
  return status === 'AVAILABLE' ? 'confirmed' : 'neutral'
}

/**
 * Formats an exact or alternative instant range in the response's IANA time zone.
 * Falls back to `DEFAULT_TIME_ZONE` only when `timeZone` is missing/invalid.
 */
export function formatSlotRange(
  startAt: string | undefined,
  endAt: string | undefined,
  timeZone: string | undefined,
): { dateLabel: string; timeRange: string; fullLabel: string } {
  const zone = resolveTimeZone(timeZone)
  const startLocal = startAt ? toZonedLocalInput(startAt, zone) : ''
  const endLocal = endAt ? toZonedLocalInput(endAt, zone) : ''
  if (!startLocal || !endLocal) {
    return { dateLabel: '—', timeRange: '—', fullLabel: i18n.t('availability.khongRoThoiGian') }
  }
  const startDay = startLocal.slice(0, 10)
  const endDay = endLocal.slice(0, 10)
  const startTime = startLocal.slice(11, 16)
  const endTime = endLocal.slice(11, 16)
  if (startDay === endDay) {
    const dateLabel = dayName(startDay)
    const timeRange = `${startTime} – ${endTime}`
    return { dateLabel, timeRange, fullLabel: `${dateLabel}, ${timeRange}` }
  }
  const dateLabel = `${dayLabel(startDay)} → ${dayLabel(endDay)}`
  const timeRange = `${startTime} → ${endTime}`
  return {
    dateLabel,
    timeRange,
    fullLabel: `${dayLabel(startDay)} ${startTime} – ${dayLabel(endDay)} ${endTime}`,
  }
}

/** Formats an ambiguous occurrence label such as "01:30 (UTC-04:00, lần 1)". */
export function formatOccurrenceBadge(
  localTime: string | undefined,
  utcOffset: string | undefined,
  occurrence: 'FIRST' | 'SECOND' | undefined,
): string {
  const time = localTime ?? '—'
  const offset = utcOffset ? `UTC${utcOffset}` : ''
  const order = occurrence === 'SECOND' ? i18n.t('availability.lan2') : i18n.t('availability.lan1')
  return offset ? `${time} (${offset}, ${order})` : `${time} (${order})`
}
