/** Sections of the group page (UI/UX audit Phase 3, 3.3), kept in `?section=`; overview = no parameter. Checked by T44. */
const SECTIONS = ['overview', 'tasks', 'members', 'availability', 'events'] as const
export type Section = (typeof SECTIONS)[number]

/** Unknown or missing `?section=` → overview. */
export function parseSection(raw: string | null): Section {
  return (SECTIONS as readonly string[]).includes(raw ?? '') ? (raw as Section) : 'overview'
}

/** Search params with `section` set (overview removes it); other parameters are kept. */
export function withSection(prev: URLSearchParams, section: Section): URLSearchParams {
  const next = new URLSearchParams(prev)
  if (section === 'overview') next.delete('section')
  else next.set('section', section)
  return next
}
