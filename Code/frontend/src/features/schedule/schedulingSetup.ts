/**
 * Scheduling setup summary (UI/UX audit Phase 3, 3.1): what Generate needs before it can place anything.
 * Pure logic only, checked by T42; `SchedulingSetupCard` does the requests.
 */
export interface SchedulingSetup {
  /** Availability rules that are switched on (Generate fails with NO_AVAILABILITY_RULE when 0). */
  activeRules: number
  /** Fixed events of the account (ONCE + WEEKLY definitions, not expanded occurrences). */
  fixedEvents: number
  /** True when Generate is sure to fail: no active availability rule. */
  needsRules: boolean
}

/**
 * Summarises the two list responses. A rule counts as active unless it says `active: false`.
 * Returns null when either response is not a list (unreadable answer → the card is hidden).
 */
export function setupStatus(rules: unknown, events: unknown): SchedulingSetup | null {
  if (!Array.isArray(rules) || !Array.isArray(events)) return null
  const activeRules = rules.filter(
    (rule) =>
      typeof rule === 'object' && rule !== null && (rule as { active?: unknown }).active !== false,
  ).length
  return { activeRules, fixedEvents: events.length, needsRules: activeRules === 0 }
}
