import i18n from 'i18next'
import { isValidTimeZone } from '@/lib/zoned-time'

/**
 * One place that turns an ISO instant into text for the screen. The text is always read in the account's IANA
 * `timezone` (never the browser zone) and follows the UI language: `18:05 03/12/2026` (vi) or
 * `03/12/2026, 18:05` (en). Time is 24 hours in both.
 */

/** Fallback zone when the account has none, like the backend. */
export const FALLBACK_TIME_ZONE = 'Asia/Ho_Chi_Minh'

export type UiLang = 'vi' | 'en'

/** The UI language (`i18n.language`), reduced to a supported one. */
export function currentLang(): UiLang {
  return (i18n.language ?? 'vi').startsWith('en') ? 'en' : 'vi'
}

/** The account zone if valid, else the fallback. */
export function resolveZone(zone: string | null | undefined): string {
  return zone && isValidTimeZone(zone) ? zone : FALLBACK_TIME_ZONE
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(zone: string, lang: UiLang): Intl.DateTimeFormat {
  const key = `${lang}|${zone}`
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'vi-VN', {
      timeZone: zone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    formatters.set(key, formatter)
  }
  return formatter
}

/**
 * An instant as date + time in the zone. `empty` is returned when there is no value; an unreadable value is
 * returned as it came.
 */
export function formatInstant(
  iso: string | null | undefined,
  zone: string | null | undefined,
  empty = '',
  lang: UiLang = currentLang(),
): string {
  if (!iso) return empty
  const epochMs = Date.parse(iso)
  if (Number.isNaN(epochMs)) return iso
  return formatterFor(resolveZone(zone), lang).format(new Date(epochMs))
}
