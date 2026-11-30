import { fromZonedLocalInput, isValidTimeZone, toZonedLocalInput } from '@/lib/zoned-time'

/**
 * Task deadlines are read and shown in the account's IANA `timezone`, like `/ai`, fixed events and the group
 * BUSY/FREE grid (`zoned-time.ts`, `Intl` only); the browser's own zone is never used.
 */

/** Fallback when the account has no valid zone, like the backend. */
export const DEFAULT_TASK_TIME_ZONE = 'Asia/Ho_Chi_Minh'

/** The account zone if valid, else the default. */
export function resolveTaskTimeZone(zone: string | null | undefined): string {
  return zone && isValidTimeZone(zone) ? zone : DEFAULT_TASK_TIME_ZONE
}

/** An ISO instant as a `datetime-local` value in the zone; '' when empty or unreadable. */
export function deadlineToInput(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return ''
  return toZonedLocalInput(iso, resolveTaskTimeZone(timeZone))
}

/**
 * A `datetime-local` value read in the zone, as an ISO instant; null when empty, malformed or skipped by a DST
 * change in that zone.
 */
export function deadlineFromInput(local: string, timeZone: string): string | null {
  const trimmed = local.trim()
  if (!trimmed) return null
  return fromZonedLocalInput(trimmed, resolveTaskTimeZone(timeZone))
}

const formatters = new Map<string, Intl.DateTimeFormat>()

/** "03/12/2026, 18:00"-style text of an instant in the zone; `empty` when there is none, the raw value if unreadable. */
export function formatTaskDateTime(
  iso: string | null | undefined,
  timeZone: string,
  empty = 'Không có hạn chót',
): string {
  if (!iso) return empty
  const epochMs = Date.parse(iso)
  if (Number.isNaN(epochMs)) return iso
  const zone = resolveTaskTimeZone(timeZone)
  let formatter = formatters.get(zone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('vi-VN', {
      timeZone: zone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    formatters.set(zone, formatter)
  }
  return formatter.format(new Date(epochMs))
}
