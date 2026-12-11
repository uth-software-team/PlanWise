/**
 * Scheduling setup summary (UI/UX audit Phase 3, 3.1): what Generate needs before it can place anything.
 * Pure logic only, checked by T42 and T45; `SchedulingSetupCard` does the requests.
 */
export interface SchedulingSetup {
  /** Availability rules that are switched on (Generate fails with NO_AVAILABILITY_RULE when 0). */
  activeRules: number
  /** Fixed events of the account (ONCE + WEEKLY definitions, not expanded occurrences). */
  fixedEvents: number
  /** True when Generate is sure to fail: no active availability rule. */
  needsRules: boolean
  /** Daily planning window as `HH:mm`, or null when the profile has none or it is unreadable / not start < end. */
  window: { start: string; end: string } | null
  /** Active rules with some time outside the window (SCH-PW: Generate only uses availability ∩ window). */
  rulesOutside: number
  /** Active rules entirely outside the window (Generate never uses them). Always ≤ `rulesOutside`. */
  rulesUnused: number
}

/** The profile's planning window as returned by `GET /users/me` (`HH:mm` or `HH:mm:ss`). */
export interface PlanningWindowInput {
  planningStart?: string
  planningEnd?: string
}

/** Seconds of the day for `HH:mm` or `HH:mm:ss`; null when unreadable. */
function secondsOfDay(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value)
  if (match === null) return null
  const [h, m, s] = [Number(match[1]), Number(match[2]), Number(match[3] ?? '0')]
  if (h > 23 || m > 59 || s > 59) return null
  return h * 3600 + m * 60 + s
}

/**
 * Summarises the two list responses and the profile's planning window. A rule counts as active unless it says
 * `active: false`. Returns null when either response is not a list (unreadable answer → the card is hidden).
 * Like the backend (AvailabilityService), a window that is missing or not start < end does not limit anything,
 * so `window` is null and no rule is counted outside it.
 */
export function setupStatus(
  rules: unknown,
  events: unknown,
  planning?: PlanningWindowInput | null,
): SchedulingSetup | null {
  if (!Array.isArray(rules) || !Array.isArray(events)) return null
  const active = rules.filter(
    (rule): rule is Record<string, unknown> =>
      typeof rule === 'object' && rule !== null && (rule as { active?: unknown }).active !== false,
  )

  const windowStart = secondsOfDay(planning?.planningStart)
  const windowEnd = secondsOfDay(planning?.planningEnd)
  const valid = windowStart !== null && windowEnd !== null && windowStart < windowEnd
  let rulesOutside = 0
  let rulesUnused = 0
  if (valid) {
    for (const rule of active) {
      const from = secondsOfDay(rule.startTime)
      const to = secondsOfDay(rule.endTime)
      if (from === null || to === null || from >= to) continue
      if (from < windowStart || to > windowEnd) rulesOutside += 1
      if (to <= windowStart || from >= windowEnd) rulesUnused += 1
    }
  }

  return {
    activeRules: active.length,
    fixedEvents: events.length,
    needsRules: active.length === 0,
    window: valid
      ? { start: planning!.planningStart!.slice(0, 5), end: planning!.planningEnd!.slice(0, 5) }
      : null,
    rulesOutside,
    rulesUnused,
  }
}
