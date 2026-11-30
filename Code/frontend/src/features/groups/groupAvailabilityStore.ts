import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import { getGroupAvailability, type MemberBusy } from './api/availabilityApi'
import {
  addDays,
  DEFAULT_TIME_ZONE,
  resolveTimeZone,
  startOfWeek,
  weekWindow,
  type CivilDate,
} from './availability'

/**
 * BUSY/FREE grid of the open group (flow 6), with the rules of the group detail store (B2): a response is applied
 * only while the context it was sent in is current (same token, same group, same epoch) and it is the newest GET.
 * The epoch changes on open, on a token change and on close. Changing the week clears the grid first, so the busy
 * times of one week are never shown under another week's dates. Weeks and days are in the account time zone given
 * on open (`availability.ts`), never the browser's.
 */
export type AvailabilityState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** Monday of the shown week in the account zone (`YYYY-MM-DD`); '' when closed. */
  weekStart: CivilDate
  /** Zone the week and the day cells are computed in. */
  timeZone: string
  members: MemberBusy[]
  /** FORBIDDEN/RESOURCE_NOT_FOUND: no data is kept; INVALID_TIME_RANGE: bad window; OTHER: keeps the last data. */
  errorCode?: 'FORBIDDEN' | 'RESOURCE_NOT_FOUND' | 'INVALID_TIME_RANGE' | 'OTHER'
  error?: unknown
}

type Context = { token: string | null; groupId: number; epoch: number }

let openGroupId: number | null = null
let boundToken: string | null = null
let epoch = 0
let latest = 0
const IDLE: AvailabilityState = {
  status: 'idle',
  weekStart: '',
  timeZone: DEFAULT_TIME_ZONE,
  members: [],
}
let state: AvailabilityState = IDLE
const listeners = new Set<() => void>()
let unsubscribeToken: (() => void) | null = null

function setState(next: AvailabilityState): void {
  state = next
  listeners.forEach((listener) => listener())
}

function currentContext(groupId: number): Context {
  return { token: getToken(), groupId, epoch }
}

function isCurrent(ctx: Context): boolean {
  return getToken() === ctx.token && openGroupId === ctx.groupId && epoch === ctx.epoch
}

function errorCodeOf(error: unknown): NonNullable<AvailabilityState['errorCode']> {
  if (error instanceof ApiError) {
    if (error.code === 'FORBIDDEN' || error.status === 403) return 'FORBIDDEN'
    if (error.code === 'RESOURCE_NOT_FOUND' || error.status === 404) return 'RESOURCE_NOT_FOUND'
    if (error.code === 'INVALID_TIME_RANGE') return 'INVALID_TIME_RANGE'
  }
  return 'OTHER'
}

/** GET of the shown week for `ctx`; applied only if `ctx` is current and no newer GET was started meanwhile. */
async function load(ctx: Context): Promise<void> {
  const id = ++latest
  const { weekStart, timeZone } = state
  const { start, end } = weekWindow(weekStart, timeZone)
  try {
    const result = await getGroupAvailability(ctx.groupId, start, end)
    if (!isCurrent(ctx) || id !== latest) return
    const members = Array.isArray(result?.members) ? result.members : null
    if (members === null) throw new Error('Unreadable availability response')
    setState({ status: 'ready', weekStart, timeZone, members })
  } catch (error) {
    if (!isCurrent(ctx) || id !== latest) return
    const errorCode = errorCodeOf(error)
    // 403/404: nothing of the group stays on screen.
    const keep = errorCode === 'OTHER' ? state.members : []
    setState({ status: 'error', weekStart, timeZone, members: keep, errorCode, error })
  }
}

function reset(): void {
  epoch += 1
  boundToken = getToken()
  const groupId = openGroupId
  if (groupId === null || !boundToken) {
    setState({ status: 'idle', weekStart: state.weekStart, timeZone: state.timeZone, members: [] })
    return
  }
  setState({ status: 'loading', weekStart: state.weekStart, timeZone: state.timeZone, members: [] })
  void load(currentContext(groupId))
}

function onTokenChange(): void {
  if (openGroupId !== null && getToken() !== boundToken) reset()
}

/**
 * Opens the grid of `groupId` on the week that contains `now`, in the account zone `timeZone` (panel mount; an
 * invalid zone falls back to Asia/Ho_Chi_Minh). Returns the function that closes it.
 */
export function openAvailability(
  groupId: number,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIME_ZONE,
): () => void {
  openGroupId = groupId
  const zone = resolveTimeZone(timeZone)
  state = { ...state, timeZone: zone, weekStart: startOfWeek(now, zone) }
  if (!unsubscribeToken) unsubscribeToken = subscribeToken(onTokenChange)
  reset()
  return closeAvailability
}

/** Panel unmount: invalidates every in-flight request of the panel. */
export function closeAvailability(): void {
  openGroupId = null
  epoch += 1
  if (unsubscribeToken) {
    unsubscribeToken()
    unsubscribeToken = null
  }
  setState(IDLE)
}

/** Shows the week `weeks` weeks away from the shown one; the grid is cleared until it loads. */
export function moveWeek(weeks: number): void {
  if (openGroupId === null) return
  showWeek(addDays(state.weekStart, weeks * 7))
}

/** Shows the week that contains `date` (e.g. "Tuần này"); the grid is cleared until it loads. */
export function showWeekOf(date: Date): void {
  if (openGroupId === null) return
  showWeek(startOfWeek(date, state.timeZone))
}

function showWeek(weekStart: CivilDate): void {
  const groupId = openGroupId
  if (groupId === null) return
  setState({ status: 'loading', weekStart, timeZone: state.timeZone, members: [] })
  void load(currentContext(groupId))
}

/** Reloads the shown week (retry); keeps the shown data until the response arrives. */
export function reloadAvailability(): void {
  const groupId = openGroupId
  if (groupId === null) return
  setState({ ...state, status: 'loading' })
  void load(currentContext(groupId))
}

export function subscribeAvailability(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getAvailabilitySnapshot(): AvailabilityState {
  return state
}

export function useGroupAvailability(): AvailabilityState {
  return useSyncExternalStore(subscribeAvailability, getAvailabilitySnapshot)
}
