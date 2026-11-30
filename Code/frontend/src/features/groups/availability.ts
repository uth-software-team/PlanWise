import { fromZonedLocalInput, isValidTimeZone, toZonedLocalInput } from '@/lib/zoned-time'

import type { BusyInterval } from './api/availabilityApi'

/**
 * Week and day math for the group BUSY/FREE grid (flow 6) in the account's IANA time zone (`zoned-time.ts`,
 * `Intl` only), like `/ai` and fixed events; the browser's own zone is never used. A day is a civil date
 * (`YYYY-MM-DD`) of that zone; a week is [Monday 00:00, next Monday 00:00) there, so a DST day keeps its real length.
 */

/** Fallback when the account has no valid zone, like the backend. */
export const DEFAULT_TIME_ZONE = 'Asia/Ho_Chi_Minh'

/** A calendar day of the account zone, `YYYY-MM-DD`. */
export type CivilDate = string

const DAY_LABELS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
const DAY_NAMES = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy']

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
  if (segments.length === 0) return 'Rảnh'
  const ranges = segments.map(
    (segment) => `${timeOf(segment.startMs, timeZone)}–${timeOf(segment.endMs, timeZone, dayEnd)}`,
  )
  return `Bận ${ranges.join(', ')}`
}

/** Column header of a day: "T2 30/11". */
export function dayLabel(day: CivilDate): string {
  const [, m, d] = partsOf(day)
  return `${DAY_LABELS[utcOf(day).getUTCDay()]} ${pad(d)}/${pad(m)}`
}

/** Full name of a day for screen readers: "Thứ Hai 30/11/2026". */
export function dayName(day: CivilDate): string {
  const [y, m, d] = partsOf(day)
  return `${DAY_NAMES[utcOf(day).getUTCDay()]} ${pad(d)}/${pad(m)}/${y}`
}

/** "30/11 – 06/12/2026" (the last day of the week is Sunday). */
export function weekLabel(weekStart: CivilDate): string {
  const [, m, d] = partsOf(weekStart)
  const [ly, lm, ld] = partsOf(addDays(weekStart, 6))
  return `${pad(d)}/${pad(m)} – ${pad(ld)}/${pad(lm)}/${ly}`
}
