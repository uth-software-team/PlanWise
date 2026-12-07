import i18n from 'i18next'
import type { CurrentUserState } from '@/features/auth/session'
import {
  DEFAULT_TIME_ZONE,
  addDays,
  civilDateOf,
  dayStartMs,
  type CivilDate,
} from '@/features/groups/availability'
import {
  fromZonedLocalInput,
  isValidTimeZone,
  toZonedLocalInput,
  zonedLocalInstants,
} from '@/lib/zoned-time'
import type {
  CalendarFixedEvent,
  CalendarGroupEvent,
  CommittedSession,
  ProposedSession,
  ScheduleGridSession,
} from './types'

/**
 * Pure time logic of the personal schedule (FIX-04). Every day, hour and offset is read in the account's IANA
 * `timezone` through `zoned-time.ts` (`Intl` only); the browser's own zone is never used. Intervals are half-open
 * `[start, end)`, like the backend. The page, the grid and the agenda only draw what these functions return.
 */

export type ViewMode = 'week' | 'day'

export interface CompletableSession {
  sessionId: number
  version: number
  title: string
  endAt: string
}

/** True when `nowMs` is strictly before the session's planned `endAt`. */
export function isBeforePlannedEnd(endAt: string, nowMs: number = Date.now()): boolean {
  const endMs = Date.parse(endAt)
  return Number.isFinite(endMs) && nowMs < endMs
}

const MINUTE_MS = 60_000
const DAY_MINUTES = 1440
/** The grid shows 06:00–24:00 wall-clock time of the account zone. */
export const GRID_START_MIN = 6 * 60
export const GRID_MINUTES = DAY_MINUTES - GRID_START_MIN

// ---------- account zone ----------

export type ZoneState =
  | { kind: 'wait' }
  | { kind: 'profile-error'; message: string }
  | { kind: 'zone'; zone: string; fallback: boolean }

/**
 * The zone the page may query with. Calendar is requested only for `zone`; while the profile loads there is no
 * zone, and a failed profile load never turns into the default zone. Only a profile that loaded but has no valid
 * zone falls back to `Asia/Ho_Chi_Minh`, like the backend.
 */
export function resolveZoneState(user: CurrentUserState): ZoneState {
  if (user.status === 'loading' || user.status === 'signed-out') return { kind: 'wait' }
  if (user.status === 'error') return { kind: 'profile-error', message: user.message }
  const raw = user.user.timezone
  const valid = typeof raw === 'string' && isValidTimeZone(raw)
  return { kind: 'zone', zone: valid ? raw : DEFAULT_TIME_ZONE, fallback: !valid }
}

export type ZoneVerdict = 'ok' | 'mismatch' | 'unverifiable'

/** Compares the zone a Calendar request was computed for with the zone the response says it used. */
export function checkServerZone(requested: string, server: string | null | undefined): ZoneVerdict {
  if (!server || !isValidTimeZone(server)) return 'unverifiable'
  return server === requested ? 'ok' : 'mismatch'
}

// ---------- days and the query window ----------

function weekdayOf(day: CivilDate): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay()
}

function daysBetween(from: CivilDate, to: CivilDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** The civil days on screen: the Monday-to-Sunday week of `anchor`, or `anchor` alone. */
export function visibleDays(anchor: CivilDate, mode: ViewMode): CivilDate[] {
  if (mode === 'day') return [anchor]
  const weekday = weekdayOf(anchor)
  const monday = addDays(anchor, weekday === 0 ? -6 : 1 - weekday)
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index))
}

/** Query window of the days: [00:00 of the first, 00:00 after the last) in the zone, as ISO instants. */
export function visibleWindow(
  days: readonly CivilDate[],
  zone: string,
): { startIso: string; endIso: string } {
  return {
    startIso: new Date(dayStartMs(days[0], zone)).toISOString(),
    endIso: new Date(dayStartMs(addDays(days[days.length - 1], 1), zone)).toISOString(),
  }
}

export function weekdayLabel(day: CivilDate): string {
  return i18n.t(`schedule.weekday.${weekdayOf(day)}`)
}

/** `dd/MM/yyyy` of a civil day. */
export function formatDay(day: CivilDate): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`
}

// ---------- wall clock and offsets ----------

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** Minutes since local midnight (0–1439) of an instant in the zone. */
export function wallMinutes(ms: number, zone: string): number {
  const local = toZonedLocalInput(new Date(ms).toISOString(), zone)
  return Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16))
}

/** Offset of the zone at an instant, in minutes east of UTC. */
export function offsetMinutes(ms: number, zone: string): number {
  const local = toZonedLocalInput(new Date(ms).toISOString(), zone)
  const asUtc = Date.UTC(
    Number(local.slice(0, 4)),
    Number(local.slice(5, 7)) - 1,
    Number(local.slice(8, 10)),
    Number(local.slice(11, 13)),
    Number(local.slice(14, 16)),
  )
  return Math.round((asUtc - Math.floor(ms / MINUTE_MS) * MINUTE_MS) / MINUTE_MS)
}

/** `GMT`, `GMT-3`, `GMT+5:30`. */
export function formatOffset(minutes: number): string {
  if (minutes === 0) return 'GMT'
  const abs = Math.abs(minutes)
  const rest = abs % 60
  return `GMT${minutes < 0 ? '-' : '+'}${Math.floor(abs / 60)}${rest ? `:${pad2(rest)}` : ''}`
}

/** `GMT+7` of the zone at an instant. */
export function zoneOffsetLabel(zone: string, atMs: number): string {
  return formatOffset(offsetMinutes(atMs, zone))
}

/** `HH:mm`; the end of the day (1440) is `24:00`. */
function clock(minutes: number): string {
  return `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`
}

/** Elapsed time, e.g. `2 giờ`, `20 phút`, `1 giờ 30 phút` (`2 h`, `20 min` in English). */
export function durationText(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / MINUTE_MS))
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  const parts: string[] = []
  if (hours > 0) parts.push(i18n.t('schedule.hoursCount', { count: hours }))
  if (rest > 0 || hours === 0) parts.push(i18n.t('schedule.minutesCount', { count: rest }))
  return parts.join(' ')
}

/**
 * `13:00–14:00`; with `withOffset`, `22:30 GMT-3 → 23:30 GMT-4`. An end on a later civil day gets `(+N)`; an end
 * exactly at midnight is `24:00` of the same day (half-open interval).
 */
export function formatItemRange(
  startMs: number,
  endMs: number,
  zone: string,
  withOffset: boolean,
): string {
  const startDay = civilDateOf(startMs, zone)
  const endDay = civilDateOf(endMs - 1, zone)
  const shift = Math.max(0, daysBetween(startDay, endDay))
  const start = clock(wallMinutes(startMs, zone))
  const end = clock(wallMinutes(endMs - 1, zone) + 1)
  const suffix = shift > 0 ? ` (+${shift})` : ''
  if (!withOffset) return `${start}–${end}${suffix}`
  const startOffset = formatOffset(offsetMinutes(startMs, zone))
  const endOffset = formatOffset(offsetMinutes(endMs - 1, zone))
  return `${start} ${startOffset} → ${end} ${endOffset}${suffix}`
}

/** Range of two ISO instants in the zone, for the edit dialog. */
export function formatRangeInZone(startIso: string, endIso: string, zone: string): string {
  const start = Date.parse(startIso)
  const end = Date.parse(endIso)
  if (Number.isNaN(start) || Number.isNaN(end) || start >= end) return `${startIso} – ${endIso}`
  return formatItemRange(start, end, zone, false)
}

// ---------- one civil day ----------

export interface OffsetChange {
  /** First instant with the new offset. */
  atMs: number
  fromOffset: number
  toOffset: number
  /** Wall-clock minutes the clock would have shown at `atMs` (1440 = 24:00). */
  wallBefore: number
  /** Wall-clock minutes it shows at `atMs`. */
  wallAfter: number
}

export interface DayFrame {
  day: CivilDate
  startMs: number
  endMs: number
  lengthMin: number
  changes: OffsetChange[]
  /** A day that is not 24 hours long or changes offset: its times need the offset to be read exactly. */
  flagged: boolean
}

/** [00:00, next 00:00) of a civil day in the zone, with the offset changes inside it (found by 15-minute sampling). */
export function buildDayFrame(day: CivilDate, zone: string): DayFrame {
  const startMs = dayStartMs(day, zone)
  const endMs = dayStartMs(addDays(day, 1), zone)
  const changes: OffsetChange[] = []
  const samples: number[] = []
  for (let t = startMs + 15 * MINUTE_MS; t < endMs; t += 15 * MINUTE_MS) samples.push(t)
  const last = endMs - MINUTE_MS
  if (last > startMs && samples[samples.length - 1] !== last) samples.push(last)

  let previousOffset = offsetMinutes(startMs, zone)
  let previousAt = startMs
  for (const t of samples) {
    const offset = offsetMinutes(t, zone)
    if (offset !== previousOffset) {
      let low = previousAt
      let high = t
      while (high - low > MINUTE_MS) {
        const middle = Math.floor((low + high) / 2 / MINUTE_MS) * MINUTE_MS
        if (offsetMinutes(middle, zone) === previousOffset) low = middle
        else high = middle
      }
      changes.push({
        atMs: high,
        fromOffset: previousOffset,
        toOffset: offset,
        wallBefore: wallMinutes(high - MINUTE_MS, zone) + 1,
        wallAfter: wallMinutes(high, zone),
      })
      previousOffset = offset
    }
    previousAt = t
  }
  const lengthMin = Math.round((endMs - startMs) / MINUTE_MS)
  return {
    day,
    startMs,
    endMs,
    lengthMin,
    changes,
    flagged: lengthMin !== DAY_MINUTES || changes.length > 0,
  }
}

/** Text of the day indicator ("Đổi giờ …"), or null for an ordinary day. */
export function describeFrame(frame: DayFrame): string | null {
  if (!frame.flagged) return null
  const raw = String(Number((frame.lengthMin / 60).toFixed(2)))
  const hours = i18n.language?.startsWith('en') ? raw : raw.replace('.', ',')
  const head =
    frame.changes.length > 0
      ? i18n.t('schedule.dst.change', {
          changes: frame.changes
            .map(
              (change) =>
                `${clock(change.wallBefore)} ${formatOffset(change.fromOffset)} → ${clock(change.wallAfter)} ${formatOffset(change.toOffset)}`,
            )
            .join('; '),
        })
      : i18n.t('schedule.dst.midnight')
  return i18n.t('schedule.dst.summary', { head, hours })
}

/**
 * True when reading a plain wall-clock label of the interval could mean two different instants: the offset differs
 * between its start and end, or its wall-clock span overlaps an hour the day repeats.
 */
export function isAmbiguousInterval(
  frame: DayFrame,
  startMs: number,
  endMs: number,
  zone: string,
): boolean {
  if (frame.changes.length === 0) return false
  if (offsetMinutes(startMs, zone) !== offsetMinutes(endMs - 1, zone)) return true
  const startWall = wallMinutes(startMs, zone)
  const endWall = wallMinutes(endMs - 1, zone) + 1
  return frame.changes.some(
    (change) =>
      change.toOffset < change.fromOffset &&
      startWall < change.wallBefore &&
      endWall > change.wallAfter,
  )
}

/** First instant of the day from which the grid draws: 06:00, or the first quarter hour after it that exists. */
function gridStartMs(frame: DayFrame, zone: string): number {
  for (let minutes = GRID_START_MIN; minutes < GRID_START_MIN + 240; minutes += 15) {
    const iso = fromZonedLocalInput(`${frame.day}T${clock(minutes)}`, zone)
    if (iso) return Date.parse(iso)
  }
  return frame.startMs + GRID_START_MIN * MINUTE_MS
}

// ---------- items, slices and layout ----------

export type ItemKind = 'fixed' | 'groupEvent' | 'proposed' | 'committed'

/** Getters, so the text follows the UI language at the time it is read. */
export const KIND_LABELS: Record<ItemKind, string> = {
  get fixed() {
    return i18n.t('schedule.kind.fixed')
  },
  get groupEvent() {
    return i18n.t('schedule.kind.groupEvent')
  },
  get proposed() {
    return i18n.t('schedule.kind.proposed')
  },
  get committed() {
    return i18n.t('schedule.kind.committed')
  },
}

export interface ScheduleItem {
  /** Fixed events: event ID + start instant (WEEKLY/CUSTOM repeats the ID). Sessions: session ID. */
  key: string
  kind: ItemKind
  title: string
  startMs: number
  endMs: number
  /** `Một lần` / `Hằng tuần` / `Tùy chỉnh` for fixed events, `Đã hoàn thành` for COMPLETED sessions, else ''. */
  tag: string
  /** Set only for PROPOSED sessions: the only items that can open the proposal edit form. */
  proposed: ProposedSession | null
  /** Set only for CONFIRMED/COMPLETED sessions. */
  committed: CommittedSession | null
  /** Set only for personal fixed events. */
  fixedEvent: CalendarFixedEvent | null
  /** Set only for CONFIRMED sessions that carry a valid optimistic-lock `version`. */
  completable: CompletableSession | null
  sessionId: number | null
}

function isProposed(session: ScheduleGridSession): session is ProposedSession {
  return 'version' in session && session.status === 'PROPOSED'
}

function completableTarget(session: ScheduleGridSession): CompletableSession | null {
  if (session.status !== 'CONFIRMED') return null
  const version = (session as { version?: unknown }).version
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) return null
  return {
    sessionId: session.sessionId,
    version,
    title: session.taskTitle,
    endAt: session.endAt,
  }
}

/** Fixed events, group events, and sessions as items; anything with an unreadable or empty range is dropped. */
export function buildItems(
  fixedEvents: readonly CalendarFixedEvent[],
  sessions: readonly ScheduleGridSession[],
  groupEvents: readonly CalendarGroupEvent[] = [],
): ScheduleItem[] {
  const items: ScheduleItem[] = []
  for (const event of fixedEvents) {
    const startMs = Date.parse(event.startAt)
    const endMs = Date.parse(event.endAt)
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs) continue
    items.push({
      key: `fixed-${event.fixedEventId}-${event.startAt}`,
      kind: 'fixed',
      title: event.title,
      startMs,
      endMs,
      tag:
        event.recurrenceType === 'WEEKLY'
          ? i18n.t('schedule.tag.weekly')
          : event.recurrenceType === 'CUSTOM'
            ? i18n.t('schedule.tag.custom')
            : i18n.t('schedule.tag.once'),
      proposed: null,
      committed: null,
      fixedEvent: event,
      completable: null,
      sessionId: null,
    })
  }
  for (const ge of groupEvents) {
    const startMs = Date.parse(ge.startAt)
    const endMs = Date.parse(ge.endAt)
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs) continue
    items.push({
      key: `group-event-${ge.eventId}`,
      kind: 'groupEvent',
      title: ge.title,
      startMs,
      endMs,
      tag: i18n.t('schedule.tag.shared'),
      proposed: null,
      committed: null,
      fixedEvent: null,
      completable: null,
      sessionId: null,
    })
  }
  for (const session of sessions) {
    const startMs = Date.parse(session.startAt)
    const endMs = Date.parse(session.endAt)
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs) continue
    const proposed = isProposed(session)
    items.push({
      key: `session-${session.sessionId}`,
      kind: proposed ? 'proposed' : 'committed',
      title: session.taskTitle,
      startMs,
      endMs,
      tag: session.status === 'COMPLETED' ? i18n.t('schedule.tag.completed') : '',
      proposed: proposed ? session : null,
      committed: proposed ? null : (session as CommittedSession),
      fixedEvent: null,
      completable: completableTarget(session),
      sessionId: session.sessionId,
    })
  }
  return items
}

/** Where a slice sits in the 06:00–24:00 grid, in minutes from 06:00. */
export interface GridBlock {
  topMin: number
  heightMin: number
}

export interface DaySlice {
  key: string
  item: ScheduleItem
  startMs: number
  endMs: number
  continuesBefore: boolean
  continuesAfter: boolean
  ambiguous: boolean
  /** The offset changes between the start and the end of the slice (its labels span a DST change). */
  crossesOffset: boolean
  /**
   * Null when nothing of the slice is at or after 06:00, and also when it crosses an offset change: a block's bottom
   * edge would then imply an end time that is not the real one, so such a slice is shown by the day indicator and
   * the agenda only.
   */
  grid: GridBlock | null
  /** True when any part of the slice is before the grid starts (06:00). */
  outside: boolean
  /** Overlap depth among drawn blocks of the day (0–3), kept for compatibility. */
  depth: number
  /** Side-by-side column index (0-based) within the overlapping cluster. */
  lane: number
  /** Total side-by-side columns in the overlapping cluster (>= 1). */
  laneCount: number
  /** Range of the whole item; with offsets only when the slice is ambiguous. */
  gridText: string
  /** Range of the whole item; with offsets and duration on a day that changes offset. */
  agendaText: string
}

export interface DayLayout {
  day: CivilDate
  frame: DayFrame
  indicator: string | null
  slices: DaySlice[]
}

/**
 * The grid block of an interval inside one day. Top = wall-clock minute of where the drawn part starts; height =
 * real elapsed minutes of the drawn part, so a block is never negative and never reorders, even across a DST change.
 */
export function gridGeometry(
  frame: DayFrame,
  gridStart: number,
  startMs: number,
  endMs: number,
  zone: string,
): GridBlock | null {
  const visibleStart = Math.max(startMs, gridStart, frame.startMs)
  const visibleEnd = Math.min(endMs, frame.endMs)
  if (visibleStart >= visibleEnd) return null
  const topMin = Math.min(
    GRID_MINUTES,
    Math.max(0, wallMinutes(visibleStart, zone) - GRID_START_MIN),
  )
  const heightMin = Math.min((visibleEnd - visibleStart) / MINUTE_MS, GRID_MINUTES - topMin)
  return heightMin > 0 ? { topMin, heightMin } : null
}

/** One layout per civil day: slices cut to the day, sorted by instant, with grid blocks and texts. */
export function buildDayLayouts(
  items: readonly ScheduleItem[],
  days: readonly CivilDate[],
  zone: string,
): DayLayout[] {
  return days.map((day) => {
    const frame = buildDayFrame(day, zone)
    const gridStart = gridStartMs(frame, zone)
    const slices: DaySlice[] = []
    for (const item of items) {
      const startMs = Math.max(item.startMs, frame.startMs)
      const endMs = Math.min(item.endMs, frame.endMs)
      if (startMs >= endMs) continue
      const ambiguous = isAmbiguousInterval(frame, startMs, endMs, zone)
      const crossesOffset =
        frame.changes.length > 0 && offsetMinutes(startMs, zone) !== offsetMinutes(endMs - 1, zone)
      slices.push({
        key: `${day}-${item.key}`,
        item,
        startMs,
        endMs,
        continuesBefore: item.startMs < frame.startMs,
        continuesAfter: item.endMs > frame.endMs,
        ambiguous,
        crossesOffset,
        grid: crossesOffset ? null : gridGeometry(frame, gridStart, startMs, endMs, zone),
        outside: startMs < gridStart,
        depth: 0,
        lane: 0,
        laneCount: 1,
        gridText: formatItemRange(item.startMs, item.endMs, zone, ambiguous),
        agendaText:
          formatItemRange(item.startMs, item.endMs, zone, frame.flagged) +
          (frame.flagged ? ` (${durationText(item.endMs - item.startMs)})` : ''),
      })
    }
    slices.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.key.localeCompare(b.key))
    const drawn: DaySlice[] = []
    for (const slice of slices) {
      if (slice.grid === null) continue
      const overlapping = drawn.filter(
        (other) => other.startMs < slice.endMs && slice.startMs < other.endMs,
      ).length
      slice.depth = Math.min(overlapping, 3)
      drawn.push(slice)
    }

    // Side-by-side column packing per connected overlap cluster of drawn blocks.
    let cluster: DaySlice[] = []
    let clusterEnd = -Infinity
    const flushCluster = () => {
      if (cluster.length === 0) return
      const laneEnds: number[] = []
      for (const item of cluster) {
        let assigned = laneEnds.findIndex((end) => end <= item.startMs)
        if (assigned === -1) {
          assigned = laneEnds.length
          laneEnds.push(item.endMs)
        } else {
          laneEnds[assigned] = item.endMs
        }
        item.lane = assigned
      }
      const total = Math.max(1, laneEnds.length)
      for (const item of cluster) {
        item.laneCount = total
      }
      cluster = []
      clusterEnd = -Infinity
    }
    for (const slice of drawn) {
      if (cluster.length > 0 && slice.startMs >= clusterEnd) {
        flushCluster()
      }
      cluster.push(slice)
      clusterEnd = Math.max(clusterEnd, slice.endMs)
    }
    flushCluster()

    return { day, frame, indicator: describeFrame(frame), slices }
  })
}

export interface OutsideChip {
  key: string
  kind: ItemKind
  title: string
  text: string
  /** The part from 06:00 is also drawn in the grid. */
  partial: boolean
}

/** Items (or parts of them) before 06:00 of a day: always shown as a chip with the title and the full time. */
export function outsideChips(layout: DayLayout): OutsideChip[] {
  return layout.slices
    .filter((slice) => slice.outside)
    .map((slice) => ({
      key: slice.key,
      kind: slice.item.kind,
      title: slice.item.title,
      text: slice.agendaText,
      partial: slice.grid !== null,
    }))
}

export interface AgendaRow {
  key: string
  sessionId: number | null
  kind: ItemKind
  label: string
  tag: string
  title: string
  text: string
  continuesBefore: boolean
  continuesAfter: boolean
  /** Only PROPOSED sessions can be opened for proposal editing. */
  proposed: ProposedSession | null
  /** Set for CONFIRMED/COMPLETED sessions. */
  committed: CommittedSession | null
  /** Set for personal fixed events. */
  fixedEvent: CalendarFixedEvent | null
  /** Set only for CONFIRMED sessions that carry a valid `version`. */
  completable: CompletableSession | null
}

/** One row per item per day, in instant order, including overlapping items. */
export function agendaRows(layout: DayLayout): AgendaRow[] {
  return layout.slices.map((slice) => ({
    key: slice.key,
    sessionId: slice.item.sessionId,
    kind: slice.item.kind,
    label: KIND_LABELS[slice.item.kind],
    tag: slice.item.tag,
    title: slice.item.title,
    text: slice.agendaText,
    continuesBefore: slice.continuesBefore,
    continuesAfter: slice.continuesAfter,
    proposed: slice.item.proposed,
    committed: slice.item.committed,
    fixedEvent: slice.item.fixedEvent,
    completable: slice.item.completable,
  }))
}

// ---------- form fields (Generate, Edit) ----------

const LOCAL_FORMAT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

export type FormInput =
  | { kind: 'unchanged'; iso: string }
  | { kind: 'ok'; iso: string }
  /** The wall-clock time happens twice (DST change); `iso` is the first occurrence. */
  | { kind: 'repeated'; iso: string; offsets: string[] }
  /** The wall-clock time does not exist (skipped by a DST change). */
  | { kind: 'missing' }
  | { kind: 'invalid' }

/**
 * Reads one `datetime-local` field in the account zone. A field that still shows the value of its original instant
 * keeps that exact instant (even the second one of a repeated hour); a changed value must exist, and a repeated one
 * takes its first occurrence.
 */
export function resolveFormInput(local: string, original: string | null, zone: string): FormInput {
  const value = local.trim()
  const match = LOCAL_FORMAT.exec(value)
  if (!match || !isValidTimeZone(zone)) return { kind: 'invalid' }
  const [year, month, dayOfMonth, hour, minute] = match.slice(1).map(Number)
  const check = new Date(Date.UTC(year, month - 1, dayOfMonth))
  if (
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== dayOfMonth ||
    hour > 23 ||
    minute > 59
  ) {
    return { kind: 'invalid' }
  }
  if (original && toZonedLocalInput(original, zone) === value) {
    return { kind: 'unchanged', iso: original }
  }
  const instants = zonedLocalInstants(value, zone)
  if (instants.length === 0) return { kind: 'missing' }
  if (instants.length === 1) return { kind: 'ok', iso: instants[0] }
  return {
    kind: 'repeated',
    iso: instants[0],
    offsets: instants.map((iso) => formatOffset(offsetMinutes(Date.parse(iso), zone))),
  }
}

/**
 * Default Generate window in the account zone: from the next full local hour, for 7 civil days at the same wall-clock
 * time (7 × 24 hours when that time does not exist).
 */
export function defaultGenerateWindow(
  nowMs: number,
  zone: string,
): { startIso: string; endIso: string } {
  const startMs =
    Math.floor(nowMs / MINUTE_MS) * MINUTE_MS -
    (wallMinutes(nowMs, zone) % 60) * MINUTE_MS +
    60 * MINUTE_MS
  const startIso = new Date(startMs).toISOString()
  const startLocal = toZonedLocalInput(startIso, zone)
  const endLocal = `${addDays(startLocal.slice(0, 10), 7)}${startLocal.slice(10)}`
  const endIso =
    fromZonedLocalInput(endLocal, zone) ?? new Date(startMs + 7 * 86_400_000).toISOString()
  return { startIso, endIso }
}

export type ManualRangeIssue = 'reversed' | 'past' | 'cross-day'

export interface ManualRangeCheck {
  ok: boolean
  issue: ManualRangeIssue | null
  message: string | null
}

/**
 * Validates a manual session time range against the current backend rules:
 * - ordered (`start < end`)
 * - not in the past (`start >= now`)
 * - stays within one local civil day in the account `zone`.
 */
export function validateManualRange(
  startIso: string,
  endIso: string,
  zone: string,
  nowMs: number = Date.now(),
): ManualRangeCheck {
  const startMs = Date.parse(startIso)
  const endMs = Date.parse(endIso)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
    return {
      ok: false,
      issue: 'reversed',
      message: i18n.t('schedule.manual.reversed'),
    }
  }
  if (startMs < nowMs) {
    return {
      ok: false,
      issue: 'past',
      message: i18n.t('schedule.manual.past'),
    }
  }
  if (civilDateOf(startMs, zone) !== civilDateOf(endMs - 1, zone)) {
    return {
      ok: false,
      issue: 'cross-day',
      message: i18n.t('schedule.manual.crossDay'),
    }
  }
  return { ok: true, issue: null, message: null }
}
