/**
 * Date-time conversion in an IANA time zone (the account's `timezone`), for `<input type="datetime-local">`.
 * Uses `Intl` only; the browser's own time zone is never used.
 */

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

/** True when `Intl` knows the zone (e.g. `Asia/Ho_Chi_Minh`). */
export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone) return false
  try {
    formatterFor(timeZone)
    return true
  } catch {
    return false
  }
}

/** Wall-clock parts of an instant in the zone, as `YYYY-MM-DDTHH:mm`. */
function wallClock(epochMs: number, timeZone: string): string {
  const parts: Record<string, string> = {}
  for (const part of formatterFor(timeZone).formatToParts(new Date(epochMs))) {
    parts[part.type] = part.value
  }
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

/** An ISO instant (e.g. `2026-12-03T17:00:00Z`) as a `datetime-local` value in the zone; '' if invalid. */
export function toZonedLocalInput(iso: string, timeZone: string): string {
  const epochMs = Date.parse(iso)
  if (Number.isNaN(epochMs) || !isValidTimeZone(timeZone)) return ''
  return wallClock(epochMs, timeZone)
}

/** Offset of the zone at an instant, in ms (local wall clock minus UTC), at minute precision. */
function offsetAt(epochMs: number, timeZone: string): number {
  const match = LOCAL_INPUT.exec(wallClock(epochMs, timeZone))
  if (!match) return 0
  const [, y, mo, d, h, mi] = match
  const asUtc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi))
  return asUtc - Math.floor(epochMs / 60_000) * 60_000
}

/**
 * Every instant (ISO, ascending) whose wall-clock time in the zone is `local`: none when the time does not exist
 * (skipped by a DST change), one normally, two when a DST change repeats it. Malformed values and unknown zones
 * give none. `fromZonedLocalInput` is unchanged and keeps taking the first of these.
 */
export function zonedLocalInstants(local: string, timeZone: string): string[] {
  const match = LOCAL_INPUT.exec(local)
  if (!match || !isValidTimeZone(timeZone)) return []
  const [, y, mo, d, h, mi] = match
  const asUtc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi))
  if (Number.isNaN(asUtc)) return []
  return [
    asUtc - offsetAt(asUtc - 86_400_000, timeZone),
    asUtc - offsetAt(asUtc + 86_400_000, timeZone),
  ]
    .filter((value, index, all) => all.indexOf(value) === index)
    .sort((a, b) => a - b)
    .filter((epochMs) => wallClock(epochMs, timeZone) === local)
    .map((epochMs) => new Date(epochMs).toISOString())
}

/**
 * A `datetime-local` value read in the zone, as an ISO instant (UTC). Returns null when the value is malformed,
 * the zone is unknown, or the wall-clock time does not exist in the zone (skipped by a DST change).
 * An ambiguous time (repeated by a DST change) resolves to its first occurrence.
 */
export function fromZonedLocalInput(local: string, timeZone: string): string | null {
  const match = LOCAL_INPUT.exec(local)
  if (!match || !isValidTimeZone(timeZone)) return null
  const [, y, mo, d, h, mi] = match
  const asUtc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi))
  if (Number.isNaN(asUtc)) return null

  // The two offsets around the wall-clock time; try the earlier instant first.
  const candidates = [
    asUtc - offsetAt(asUtc - 86_400_000, timeZone),
    asUtc - offsetAt(asUtc + 86_400_000, timeZone),
  ]
    .filter((value, index, all) => all.indexOf(value) === index)
    .sort((a, b) => a - b)
  for (const epochMs of candidates) {
    if (wallClock(epochMs, timeZone) === local) return new Date(epochMs).toISOString()
  }
  return null
}
