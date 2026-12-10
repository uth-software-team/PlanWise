import { useEffect, useSyncExternalStore } from 'react'

import { listPendingAssignments } from '@/features/assignments/api/assignmentsApi'
import { getToken, subscribeToken } from '@/lib/auth-token'

import { listMyInvitations } from './api/invitationsApi'

/**
 * What waits for the signed-in user's answer (UI/UX audit Phase 3, 3.2): pending assignments
 * (`GET /assignments?status=PENDING`, the caller's own, count = list length) and pending group invitations
 * (`GET /group-invitations?status=PENDING&page=0&size=1`, count = `totalElements`). Group events have no
 * "my response" filter on the server, so they are not counted. Read-only; loaded when a page using the counts
 * mounts or the account changes. Results are tagged with the token they were loaded for and the newest request
 * wins, so another account's counts are never shown. A failed or unreadable answer gives `null` (nothing shown).
 */
export type PendingCounts = {
  /** Pending assignments; null = unknown (loading, failed or unreadable). */
  assignments: number | null
  /** Pending invitations; null = unknown. */
  invitations: number | null
}

type Snapshot = PendingCounts & { token: string | null }

const UNKNOWN: PendingCounts = { assignments: null, invitations: null }
const EMPTY: Snapshot = { token: null, ...UNKNOWN }

let snapshot: Snapshot = EMPTY
let latest = 0
const listeners = new Set<() => void>()

function set(next: Snapshot): void {
  snapshot = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Pending assignments answer: a list (its length), else null. */
export function readAssignmentCount(value: unknown): number | null {
  return Array.isArray(value) ? value.length : null
}

/** Pending invitations page: `totalElements` when it is a whole number ≥ 0, else null. */
export function readInvitationCount(value: unknown): number | null {
  if (typeof value !== 'object' || value === null) return null
  const total = (value as { totalElements?: unknown }).totalElements
  return isCount(total) ? total : null
}

/** Counts for the given token only (another account's counts read as unknown). */
export function pendingCountsFor(token: string | null): PendingCounts {
  return token !== null && snapshot.token === token
    ? { assignments: snapshot.assignments, invitations: snapshot.invitations }
    : UNKNOWN
}

/**
 * Re-reads both counts for the current token. `stale` = a newer refresh started or the account changed meanwhile
 * (nothing stored); `signed-out` = no token (counts cleared).
 */
export async function refreshPendingCounts(): Promise<'ok' | 'stale' | 'signed-out'> {
  const token = getToken()
  const mine = ++latest
  if (!token) {
    set(EMPTY)
    return 'signed-out'
  }
  if (snapshot.token !== token) set({ token, ...UNKNOWN })
  const [assignments, invitations] = await Promise.allSettled([
    listPendingAssignments(),
    listMyInvitations('PENDING', 0, 1),
  ])
  if (mine !== latest || getToken() !== token) return 'stale'
  set({
    token,
    assignments: assignments.status === 'fulfilled' ? readAssignmentCount(assignments.value) : null,
    invitations: invitations.status === 'fulfilled' ? readInvitationCount(invitations.value) : null,
  })
  return 'ok'
}

/** Counts of the signed-in account; loads them on mount and on every account change. */
export function usePendingCounts(): PendingCounts {
  const token = useSyncExternalStore(subscribeToken, getToken, getToken)
  const current = useSyncExternalStore(subscribe, () => snapshot)
  useEffect(() => {
    void refreshPendingCounts()
  }, [token])
  return token !== null && current.token === token
    ? { assignments: current.assignments, invitations: current.invitations }
    : UNKNOWN
}
