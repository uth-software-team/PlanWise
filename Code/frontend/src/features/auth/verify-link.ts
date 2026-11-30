/**
 * The emailed confirmation link is `/verify-email#token=…` (TV1 2026-11-30): a fragment is never sent to a server or
 * kept in access logs. Returns the trimmed token, or '' when the fragment has none.
 */
export function tokenFromHash(hash: string): string {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash)
  return (params.get('token') ?? '').trim()
}
