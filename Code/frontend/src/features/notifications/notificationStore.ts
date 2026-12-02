import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import {
  PAGE_SIZE,
  getUnreadCount,
  isListableNotification,
  isValidNotificationId,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  readUnreadCount,
  type AppNotification,
} from './api/notificationsApi'

/**
 * In-app notifications of the signed-in user (WP-1): a server-backed unread badge (`GET /notifications/unread-count`)
 * for the bell, and a paged list (`GET /notifications`) for the page. Everything is bound to the token: every request
 * carries `{token, epoch}`, the epoch changes on start, on a token change and on stop, so a late response of another
 * account changes nothing and the previous account's rows and count are dropped at once. Each kind of GET also carries
 * a counter (the newest GET wins). The read PATCHes are idempotent on the server, so they may be repeated; after each
 * one the badge and the current page are reloaded from the server.
 */
export type ListState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** Rows of the current page. On `error` this keeps the last good page. */
  items: AppNotification[]
  page: number
  totalPages: number
  totalElements: number
  error?: unknown
}

export type NotificationsState = {
  /** Server count of unread rows; null until the first successful answer for this account. */
  unread: number | null
  list: ListState
  /** Rows whose mark-one PATCH is in flight. */
  busyIds: readonly number[]
  /** Mark-all PATCH in flight. */
  markingAll: boolean
}

/** `ok` confirmed; `ignored` nothing sent; `error` the PATCH failed; `stale` the account or page changed meanwhile. */
export type ActionResult =
  | { status: 'ok' }
  | { status: 'ignored' }
  | { status: 'error'; error: unknown }
  | { status: 'stale' }

type Context = { token: string; epoch: number }
type LoadResult = 'ok' | 'error' | 'stale' | 'superseded'

const IDLE_LIST: ListState = { status: 'idle', items: [], page: 0, totalPages: 0, totalElements: 0 }
const IDLE: NotificationsState = { unread: null, list: IDLE_LIST, busyIds: [], markingAll: false }

let started = false
let listOpen = false
let boundToken: string | null = null
let epoch = 0
let latestCount = 0
let latestList = 0
let snapshot: NotificationsState = IDLE
const listeners = new Set<() => void>()
let unsubscribeToken: (() => void) | null = null

function setSnapshot(next: NotificationsState): void {
  snapshot = next
  listeners.forEach((listener) => listener())
}

function currentContext(): Context | null {
  const token = getToken()
  return started && token ? { token, epoch } : null
}

function isCurrent(ctx: Context): boolean {
  return started && getToken() === ctx.token && epoch === ctx.epoch
}

/** Reloads the unread count; a late or older answer is dropped. */
async function loadCount(ctx: Context): Promise<LoadResult> {
  const id = ++latestCount
  try {
    const count = readUnreadCount(await getUnreadCount())
    if (!isCurrent(ctx)) return 'stale'
    if (id !== latestCount) return 'superseded'
    if (count === null) return 'error'
    setSnapshot({ ...snapshot, unread: count })
    return 'ok'
  } catch {
    if (!isCurrent(ctx)) return 'stale'
    return id !== latestCount ? 'superseded' : 'error'
  }
}

/** Loads one page of the list for `ctx`; applied only while `ctx` is current and no newer list GET was started. */
async function loadPage(ctx: Context, page: number): Promise<LoadResult> {
  const id = ++latestList
  if (snapshot.list.items.length === 0 || snapshot.list.page !== page) {
    setSnapshot({ ...snapshot, list: { ...snapshot.list, status: 'loading', page } })
  }
  try {
    const data = await listNotifications(page, PAGE_SIZE)
    if (!isCurrent(ctx) || !listOpen) return 'stale'
    if (id !== latestList) return 'superseded'
    if (!data || !Array.isArray(data.content)) throw new Error('Unreadable notification list')
    setSnapshot({
      ...snapshot,
      list: {
        status: 'ready',
        items: data.content.filter(isListableNotification),
        page: Number.isSafeInteger(data.page) ? (data.page as number) : page,
        totalPages: Number.isSafeInteger(data.totalPages) ? (data.totalPages as number) : 0,
        totalElements: Number.isSafeInteger(data.totalElements)
          ? (data.totalElements as number)
          : 0,
      },
    })
    return 'ok'
  } catch (error) {
    if (!isCurrent(ctx) || !listOpen) return 'stale'
    if (id !== latestList) return 'superseded'
    setSnapshot({ ...snapshot, list: { ...snapshot.list, status: 'error', error } })
    return 'error'
  }
}

/** New epoch: drops every in-flight result and the previous account's data, then loads the badge for the token. */
function reset(): void {
  epoch += 1
  boundToken = getToken()
  setSnapshot(IDLE)
  const ctx = currentContext()
  if (!ctx) return
  void loadCount(ctx)
  if (listOpen) void loadPage(ctx, 0)
}

function onTokenChange(): void {
  if (started && getToken() !== boundToken) reset()
}

/** Starts the badge for the signed-in shell (bell mount). Returns the function that stops it (unmount). */
export function startNotifications(): () => void {
  started = true
  if (!unsubscribeToken) unsubscribeToken = subscribeToken(onTokenChange)
  reset()
  return stopNotifications
}

export function stopNotifications(): void {
  started = false
  listOpen = false
  epoch += 1
  if (unsubscribeToken) {
    unsubscribeToken()
    unsubscribeToken = null
  }
  setSnapshot(IDLE)
}

/** Opens the list (page mount): loads page 0 and refreshes the badge. Returns the function that closes it. */
export function openNotificationList(): () => void {
  listOpen = true
  const ctx = currentContext()
  if (ctx) {
    void loadCount(ctx)
    void loadPage(ctx, 0)
  }
  return closeNotificationList
}

export function closeNotificationList(): void {
  listOpen = false
  latestList += 1
  setSnapshot({ ...snapshot, list: IDLE_LIST, busyIds: [], markingAll: false })
}

/** Reloads the badge and the given page (GET only). */
export async function refreshNotifications(
  page = snapshot.list.page,
): Promise<'ok' | 'error' | 'stale'> {
  const ctx = currentContext()
  if (!ctx) return 'stale'
  const [count, list] = await Promise.all([
    loadCount(ctx),
    listOpen ? loadPage(ctx, Math.max(0, page)) : Promise.resolve<LoadResult>('ok'),
  ])
  if (count === 'stale' || list === 'stale') return 'stale'
  return count === 'error' || list === 'error' ? 'error' : 'ok'
}

/** Opens another page of the list. */
export async function goToNotificationPage(page: number): Promise<void> {
  const ctx = currentContext()
  if (!ctx || !listOpen || !Number.isSafeInteger(page) || page < 0) return
  await loadPage(ctx, page)
}

/** After a confirmed write: the server decides the badge and the page. */
async function reloadAfterWrite(ctx: Context): Promise<void> {
  await Promise.all([
    loadCount(ctx),
    listOpen ? loadPage(ctx, snapshot.list.page) : Promise.resolve(),
  ])
}

/** `PATCH /notifications/{id}/read`. Repeating it is safe; an unknown, busy or already read row sends nothing. */
export async function markNotificationAsRead(id: number): Promise<ActionResult> {
  const ctx = currentContext()
  if (!ctx) return { status: 'stale' }
  const row = snapshot.list.items.find((item) => item.id === id)
  if (!isValidNotificationId(id) || !row || row.isRead || snapshot.busyIds.includes(id)) {
    return { status: 'ignored' }
  }
  setSnapshot({ ...snapshot, busyIds: [...snapshot.busyIds, id] })
  let failure: unknown = null
  try {
    await markNotificationRead(id)
  } catch (error) {
    failure = error
  }
  if (!isCurrent(ctx)) return { status: 'stale' }
  setSnapshot({ ...snapshot, busyIds: snapshot.busyIds.filter((value) => value !== id) })
  if (failure === null) {
    await reloadAfterWrite(ctx)
    return isCurrent(ctx) ? { status: 'ok' } : { status: 'stale' }
  }
  // A 404 means the row is gone for this account: show the server's current page instead.
  if (failure instanceof ApiError && failure.status === 404) await reloadAfterWrite(ctx)
  return isCurrent(ctx) ? { status: 'error', error: failure } : { status: 'stale' }
}

/** `PATCH /notifications/read-all`: only one at a time; the server decides the unread rows. */
export async function markAllNotificationsAsRead(): Promise<ActionResult> {
  const ctx = currentContext()
  if (!ctx) return { status: 'stale' }
  if (snapshot.markingAll) return { status: 'ignored' }
  setSnapshot({ ...snapshot, markingAll: true })
  let failure: unknown = null
  try {
    await markAllNotificationsRead()
  } catch (error) {
    failure = error
  }
  if (!isCurrent(ctx)) return { status: 'stale' }
  setSnapshot({ ...snapshot, markingAll: false })
  if (failure === null) {
    await reloadAfterWrite(ctx)
    return isCurrent(ctx) ? { status: 'ok' } : { status: 'stale' }
  }
  return { status: 'error', error: failure }
}

export function subscribeNotifications(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getNotificationsSnapshot(): NotificationsState {
  return snapshot
}

export function useNotifications(): NotificationsState {
  return useSyncExternalStore(subscribeNotifications, getNotificationsSnapshot)
}
