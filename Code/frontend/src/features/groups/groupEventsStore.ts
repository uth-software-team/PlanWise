import i18n from 'i18next'
import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'
import { toZonedLocalInput } from '@/lib/zoned-time'

import { findCommonTimes } from './api/availabilityApi'
import {
  cancelGroupEvent,
  conflictReasonOf,
  getGroupEventDetail,
  GROUP_EVENTS_PAGE_SIZE,
  listGroupEventsForGroup,
  listMyGroupEventInvitations,
  respondToGroupEvent,
  type ExpectedParticipant,
  type GroupEventDetail,
  type GroupEventInboxItem,
  type GroupEventManageItem,
} from './api/groupEventsApi'
import { resolveTimeZone } from './availability'

export type GroupEventsManageState = {
  status: 'idle' | 'loading' | 'ready' | 'forbidden' | 'error'
  items: GroupEventManageItem[]
  page: number
  totalPages: number
  totalElements: number
  busyIds: readonly number[]
  error?: unknown
}

export type GroupEventInboxState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  items: GroupEventInboxItem[]
  page: number
  totalPages: number
  totalElements: number
  busyIds: readonly number[]
  error?: unknown
}

export type GroupEventDetailState = {
  status: 'idle' | 'loading' | 'ready' | 'forbidden' | 'not-found' | 'error'
  event: GroupEventDetail | null
  busy: boolean
  actionError?: string
  error?: unknown
}

export type ActionOutcome =
  | { status: 'ok'; event: GroupEventDetail }
  | { status: 'stale' }
  | { status: 'error'; message: string; reason?: string }

// ---------- 1. Leader manage list (/groups/:groupId) ----------

type ManageContext = { token: string | null; groupId: number; epoch: number }

let manageGroupId: number | null = null
let manageToken: string | null = null
let manageEpoch = 0
let manageLatest = 0
let manageUnsubToken: (() => void) | null = null

const IDLE_MANAGE: GroupEventsManageState = {
  status: 'idle',
  items: [],
  page: 0,
  totalPages: 0,
  totalElements: 0,
  busyIds: [],
}
let manageState: GroupEventsManageState = IDLE_MANAGE
const manageListeners = new Set<() => void>()

function setManageState(next: GroupEventsManageState): void {
  manageState = next
  manageListeners.forEach((l) => l())
}

function isManageCurrent(ctx: ManageContext): boolean {
  return getToken() === ctx.token && manageGroupId === ctx.groupId && manageEpoch === ctx.epoch
}

async function fetchManagePage(ctx: ManageContext, page: number): Promise<void> {
  const id = ++manageLatest
  setManageState({ ...manageState, status: 'loading', error: undefined })
  try {
    const res = await listGroupEventsForGroup(ctx.groupId, page, GROUP_EVENTS_PAGE_SIZE)
    if (!isManageCurrent(ctx) || id !== manageLatest) return
    setManageState({
      status: 'ready',
      items: res.content ?? [],
      page: res.page ?? page,
      totalPages: res.totalPages ?? 0,
      totalElements: res.totalElements ?? 0,
      busyIds: [],
    })
  } catch (error) {
    if (!isManageCurrent(ctx) || id !== manageLatest) return
    if (error instanceof ApiError && (error.status === 403 || error.code === 'FORBIDDEN')) {
      setManageState({ ...IDLE_MANAGE, status: 'forbidden', error })
      return
    }
    setManageState({ ...manageState, status: 'error', error })
  }
}

function resetManage(): void {
  manageEpoch += 1
  manageToken = getToken()
  if (manageGroupId === null || !manageToken) {
    setManageState(IDLE_MANAGE)
    return
  }
  setManageState({ ...IDLE_MANAGE, status: 'loading' })
  void fetchManagePage({ token: manageToken, groupId: manageGroupId, epoch: manageEpoch }, 0)
}

export function openGroupEventsManage(groupId: number): () => void {
  manageGroupId = groupId
  if (!manageUnsubToken) {
    manageUnsubToken = subscribeToken(() => {
      if (manageGroupId !== null && getToken() !== manageToken) resetManage()
    })
  }
  resetManage()
  return closeGroupEventsManage
}

export function closeGroupEventsManage(): void {
  manageGroupId = null
  manageEpoch += 1
  if (manageUnsubToken) {
    manageUnsubToken()
    manageUnsubToken = null
  }
  setManageState(IDLE_MANAGE)
}

export function refreshGroupEventsManage(page = manageState.page): void {
  if (manageGroupId === null || !getToken()) return
  void fetchManagePage({ token: getToken(), groupId: manageGroupId, epoch: manageEpoch }, page)
}

export async function cancelEventInManage(eventId: number): Promise<ActionOutcome> {
  if (manageGroupId === null || !getToken()) return { status: 'stale' }
  if (manageState.busyIds.includes(eventId)) return { status: 'stale' }
  const ctx: ManageContext = { token: getToken(), groupId: manageGroupId, epoch: manageEpoch }
  setManageState({ ...manageState, busyIds: [...manageState.busyIds, eventId] })
  try {
    const updated = await cancelGroupEvent(eventId)
    if (!isManageCurrent(ctx)) return { status: 'stale' }
    setManageState({
      ...manageState,
      busyIds: manageState.busyIds.filter((id) => id !== eventId),
    })
    void fetchManagePage(ctx, manageState.page)
    if (myGroupEventsGroupId === ctx.groupId) {
      loadMyGroupEventsInGroupPage(myGroupEventsState.page)
    }
    return { status: 'ok', event: updated }
  } catch (error) {
    if (!isManageCurrent(ctx)) return { status: 'stale' }
    setManageState({
      ...manageState,
      busyIds: manageState.busyIds.filter((id) => id !== eventId),
    })
    if (
      error instanceof ApiError &&
      (error.status === 403 || error.status === 404 || error.status === 409)
    ) {
      void fetchManagePage(ctx, manageState.page)
    }
    return { status: 'error', message: eventActionErrorMessage(error, 'cancel') }
  }
}

export function useGroupEventsManage(): GroupEventsManageState {
  return useSyncExternalStore(
    (l) => {
      manageListeners.add(l)
      return () => manageListeners.delete(l)
    },
    () => manageState,
  )
}

export function getGroupEventsManageSnapshot(): GroupEventsManageState {
  return manageState
}

// ---------- 2. Invitee inbox (/groups/events) ----------

type InboxContext = { token: string | null; epoch: number }

let inboxOpen = false
let inboxToken: string | null = null
let inboxEpoch = 0
let inboxLatest = 0
let inboxUnsubToken: (() => void) | null = null

const IDLE_INBOX: GroupEventInboxState = {
  status: 'idle',
  items: [],
  page: 0,
  totalPages: 0,
  totalElements: 0,
  busyIds: [],
}
let inboxState: GroupEventInboxState = IDLE_INBOX
const inboxListeners = new Set<() => void>()

function setInboxState(next: GroupEventInboxState): void {
  inboxState = next
  inboxListeners.forEach((l) => l())
}

function isInboxCurrent(ctx: InboxContext): boolean {
  return inboxOpen && getToken() === ctx.token && inboxEpoch === ctx.epoch
}

async function fetchInboxPage(ctx: InboxContext, page: number): Promise<void> {
  const id = ++inboxLatest
  setInboxState({ ...inboxState, status: 'loading', error: undefined })
  try {
    const res = await listMyGroupEventInvitations(page, GROUP_EVENTS_PAGE_SIZE)
    if (!isInboxCurrent(ctx) || id !== inboxLatest) return
    setInboxState({
      status: 'ready',
      items: res.content ?? [],
      page: res.page ?? page,
      totalPages: res.totalPages ?? 0,
      totalElements: res.totalElements ?? 0,
      busyIds: [],
    })
  } catch (error) {
    if (!isInboxCurrent(ctx) || id !== inboxLatest) return
    setInboxState({ ...inboxState, status: 'error', error })
  }
}

function resetInbox(): void {
  inboxEpoch += 1
  inboxToken = getToken()
  if (!inboxOpen || !inboxToken) {
    setInboxState(IDLE_INBOX)
    return
  }
  setInboxState({ ...IDLE_INBOX, status: 'loading' })
  void fetchInboxPage({ token: inboxToken, epoch: inboxEpoch }, 0)
}

export function openGroupEventInbox(): () => void {
  inboxOpen = true
  if (!inboxUnsubToken) {
    inboxUnsubToken = subscribeToken(() => {
      if (inboxOpen && getToken() !== inboxToken) resetInbox()
    })
  }
  resetInbox()
  return closeGroupEventInbox
}

export function closeGroupEventInbox(): void {
  inboxOpen = false
  inboxEpoch += 1
  if (inboxUnsubToken) {
    inboxUnsubToken()
    inboxUnsubToken = null
  }
  setInboxState(IDLE_INBOX)
}

export function loadGroupEventInboxPage(page: number): void {
  if (!inboxOpen || !getToken()) return
  void fetchInboxPage({ token: getToken(), epoch: inboxEpoch }, page)
}

export async function respondInInbox(
  eventId: number,
  decision: 'ACCEPT' | 'DECLINE',
): Promise<ActionOutcome> {
  if (!inboxOpen || !getToken()) return { status: 'stale' }
  if (inboxState.busyIds.includes(eventId)) return { status: 'stale' }
  const ctx: InboxContext = { token: getToken(), epoch: inboxEpoch }
  setInboxState({ ...inboxState, busyIds: [...inboxState.busyIds, eventId] })
  try {
    const updated = await respondToGroupEvent(eventId, decision)
    if (!isInboxCurrent(ctx)) return { status: 'stale' }
    setInboxState({
      ...inboxState,
      busyIds: inboxState.busyIds.filter((id) => id !== eventId),
      items: inboxState.items.map((item) =>
        item.id === eventId
          ? {
              ...item,
              myResponse: updated.myResponse ?? item.myResponse,
              status: updated.status ?? item.status,
            }
          : item,
      ),
    })
    return { status: 'ok', event: updated }
  } catch (error) {
    if (!isInboxCurrent(ctx)) return { status: 'stale' }
    setInboxState({
      ...inboxState,
      busyIds: inboxState.busyIds.filter((id) => id !== eventId),
    })
    const reason = error instanceof ApiError ? conflictReasonOf(error.data) : undefined
    if (
      error instanceof ApiError &&
      (error.status === 403 || error.status === 404 || error.status === 409)
    ) {
      void fetchInboxPage(ctx, inboxState.page)
    }
    return { status: 'error', message: eventActionErrorMessage(error, 'respond', reason), reason }
  }
}

export function useGroupEventInbox(): GroupEventInboxState {
  return useSyncExternalStore(
    (l) => {
      inboxListeners.add(l)
      return () => inboxListeners.delete(l)
    },
    () => inboxState,
  )
}

export function getGroupEventInboxSnapshot(): GroupEventInboxState {
  return inboxState
}

// ---------- 3. Event detail (/groups/events/:eventId) ----------

type DetailContext = { token: string | null; eventId: number; epoch: number }

let detailEventId: number | null = null
let detailToken: string | null = null
let detailEpoch = 0
let detailLatest = 0
let detailUnsubToken: (() => void) | null = null

const IDLE_DETAIL: GroupEventDetailState = {
  status: 'idle',
  event: null,
  busy: false,
}
let detailState: GroupEventDetailState = IDLE_DETAIL
const detailListeners = new Set<() => void>()

function setDetailState(next: GroupEventDetailState): void {
  detailState = next
  detailListeners.forEach((l) => l())
}

function isDetailCurrent(ctx: DetailContext): boolean {
  return getToken() === ctx.token && detailEventId === ctx.eventId && detailEpoch === ctx.epoch
}

async function fetchDetail(ctx: DetailContext): Promise<void> {
  const id = ++detailLatest
  setDetailState({ ...detailState, status: 'loading', actionError: undefined, error: undefined })
  try {
    const res = await getGroupEventDetail(ctx.eventId)
    if (!isDetailCurrent(ctx) || id !== detailLatest) return
    setDetailState({ status: 'ready', event: res, busy: false })
  } catch (error) {
    if (!isDetailCurrent(ctx) || id !== detailLatest) return
    if (error instanceof ApiError) {
      if (error.status === 403 || error.code === 'FORBIDDEN') {
        setDetailState({ status: 'forbidden', event: null, busy: false, error })
        return
      }
      if (error.status === 404 || error.code === 'RESOURCE_NOT_FOUND') {
        setDetailState({ status: 'not-found', event: null, busy: false, error })
        return
      }
    }
    setDetailState({ status: 'error', event: null, busy: false, error })
  }
}

function resetDetail(): void {
  detailEpoch += 1
  detailToken = getToken()
  if (detailEventId === null || !detailToken) {
    setDetailState(IDLE_DETAIL)
    return
  }
  setDetailState({ status: 'loading', event: null, busy: false })
  void fetchDetail({ token: detailToken, eventId: detailEventId, epoch: detailEpoch })
}

export function openGroupEventDetail(eventId: number): () => void {
  detailEventId = eventId
  if (!detailUnsubToken) {
    detailUnsubToken = subscribeToken(() => {
      if (detailEventId !== null && getToken() !== detailToken) resetDetail()
    })
  }
  resetDetail()
  return closeGroupEventDetail
}

export function closeGroupEventDetail(): void {
  detailEventId = null
  detailEpoch += 1
  if (detailUnsubToken) {
    detailUnsubToken()
    detailUnsubToken = null
  }
  setDetailState(IDLE_DETAIL)
}

export function reloadGroupEventDetail(): void {
  if (detailEventId === null || !getToken()) return
  void fetchDetail({ token: getToken(), eventId: detailEventId, epoch: detailEpoch })
}

export async function respondOnDetail(decision: 'ACCEPT' | 'DECLINE'): Promise<ActionOutcome> {
  if (detailEventId === null || !getToken() || detailState.busy) return { status: 'stale' }
  const ctx: DetailContext = { token: getToken(), eventId: detailEventId, epoch: detailEpoch }
  setDetailState({ ...detailState, busy: true, actionError: undefined })
  try {
    const updated = await respondToGroupEvent(ctx.eventId, decision)
    if (!isDetailCurrent(ctx)) return { status: 'stale' }
    setDetailState({ status: 'ready', event: updated, busy: false })
    if (inboxOpen) loadGroupEventInboxPage(inboxState.page)
    if (myGroupEventsGroupId !== null && myGroupEventsGroupId === updated.groupId) {
      loadMyGroupEventsInGroupPage(myGroupEventsState.page)
    }
    return { status: 'ok', event: updated }
  } catch (error) {
    if (!isDetailCurrent(ctx)) return { status: 'stale' }
    const reason = error instanceof ApiError ? conflictReasonOf(error.data) : undefined
    const message = eventActionErrorMessage(error, 'respond', reason)
    setDetailState({ ...detailState, busy: false, actionError: message })
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
      void fetchDetail(ctx)
    }
    return { status: 'error', message, reason }
  }
}

export async function cancelOnDetail(): Promise<ActionOutcome> {
  if (detailEventId === null || !getToken() || detailState.busy) return { status: 'stale' }
  const ctx: DetailContext = { token: getToken(), eventId: detailEventId, epoch: detailEpoch }
  setDetailState({ ...detailState, busy: true, actionError: undefined })
  try {
    const updated = await cancelGroupEvent(ctx.eventId)
    if (!isDetailCurrent(ctx)) return { status: 'stale' }
    setDetailState({ status: 'ready', event: updated, busy: false })
    if (manageGroupId !== null && manageGroupId === updated.groupId) {
      refreshGroupEventsManage(manageState.page)
    }
    if (myGroupEventsGroupId !== null && myGroupEventsGroupId === updated.groupId) {
      loadMyGroupEventsInGroupPage(myGroupEventsState.page)
    }
    return { status: 'ok', event: updated }
  } catch (error) {
    if (!isDetailCurrent(ctx)) return { status: 'stale' }
    const message = eventActionErrorMessage(error, 'cancel')
    setDetailState({ ...detailState, busy: false, actionError: message })
    if (
      error instanceof ApiError &&
      (error.status === 403 || error.status === 404 || error.status === 409)
    ) {
      void fetchDetail(ctx)
    }
    return { status: 'error', message }
  }
}

export function useGroupEventDetail(): GroupEventDetailState {
  return useSyncExternalStore(
    (l) => {
      detailListeners.add(l)
      return () => detailListeners.delete(l)
    },
    () => detailState,
  )
}

export function getGroupEventDetailSnapshot(): GroupEventDetailState {
  return detailState
}

// ---------- 3b. Caller's events in the open group (/groups/:groupId) ----------

type MyGroupEventsContext = { token: string | null; groupId: number; epoch: number }

let myGroupEventsGroupId: number | null = null
let myGroupEventsToken: string | null = null
let myGroupEventsEpoch = 0
let myGroupEventsLatest = 0
let myGroupEventsUnsubToken: (() => void) | null = null

const IDLE_MY_GROUP_EVENTS: GroupEventInboxState = {
  status: 'idle',
  items: [],
  page: 0,
  totalPages: 0,
  totalElements: 0,
  busyIds: [],
}
let myGroupEventsState: GroupEventInboxState = IDLE_MY_GROUP_EVENTS
const myGroupEventsListeners = new Set<() => void>()

function setMyGroupEventsState(next: GroupEventInboxState): void {
  myGroupEventsState = next
  myGroupEventsListeners.forEach((l) => l())
}

function isMyGroupEventsCurrent(ctx: MyGroupEventsContext): boolean {
  return (
    getToken() === ctx.token &&
    myGroupEventsGroupId === ctx.groupId &&
    myGroupEventsEpoch === ctx.epoch
  )
}

async function fetchMyGroupEventsPage(ctx: MyGroupEventsContext, page: number): Promise<void> {
  const id = ++myGroupEventsLatest
  setMyGroupEventsState({ ...myGroupEventsState, status: 'loading', error: undefined })
  try {
    const res = await listMyGroupEventInvitations(page, GROUP_EVENTS_PAGE_SIZE, ctx.groupId)
    if (!isMyGroupEventsCurrent(ctx) || id !== myGroupEventsLatest) return
    setMyGroupEventsState({
      status: 'ready',
      items: res.content ?? [],
      page: res.page ?? page,
      totalPages: res.totalPages ?? 0,
      totalElements: res.totalElements ?? 0,
      busyIds: [],
    })
  } catch (error) {
    if (!isMyGroupEventsCurrent(ctx) || id !== myGroupEventsLatest) return
    setMyGroupEventsState({ ...myGroupEventsState, status: 'error', error })
  }
}

function resetMyGroupEvents(): void {
  myGroupEventsEpoch += 1
  myGroupEventsToken = getToken()
  if (myGroupEventsGroupId === null || !myGroupEventsToken) {
    setMyGroupEventsState(IDLE_MY_GROUP_EVENTS)
    return
  }
  setMyGroupEventsState({ ...IDLE_MY_GROUP_EVENTS, status: 'loading' })
  void fetchMyGroupEventsPage(
    { token: myGroupEventsToken, groupId: myGroupEventsGroupId, epoch: myGroupEventsEpoch },
    0,
  )
}

export function openMyGroupEventsInGroup(groupId: number): () => void {
  myGroupEventsGroupId = groupId
  if (!myGroupEventsUnsubToken) {
    myGroupEventsUnsubToken = subscribeToken(() => {
      if (myGroupEventsGroupId !== null && getToken() !== myGroupEventsToken) {
        resetMyGroupEvents()
      }
    })
  }
  resetMyGroupEvents()
  return closeMyGroupEventsInGroup
}

export function closeMyGroupEventsInGroup(): void {
  myGroupEventsGroupId = null
  myGroupEventsEpoch += 1
  if (myGroupEventsUnsubToken) {
    myGroupEventsUnsubToken()
    myGroupEventsUnsubToken = null
  }
  setMyGroupEventsState(IDLE_MY_GROUP_EVENTS)
}

export function loadMyGroupEventsInGroupPage(page: number): void {
  if (myGroupEventsGroupId === null || !getToken()) return
  void fetchMyGroupEventsPage(
    { token: getToken(), groupId: myGroupEventsGroupId, epoch: myGroupEventsEpoch },
    page,
  )
}

export async function respondInGroupMyEvents(
  eventId: number,
  decision: 'ACCEPT' | 'DECLINE',
): Promise<ActionOutcome> {
  if (myGroupEventsGroupId === null || !getToken()) return { status: 'stale' }
  if (myGroupEventsState.busyIds.includes(eventId)) return { status: 'stale' }
  const ctx: MyGroupEventsContext = {
    token: getToken(),
    groupId: myGroupEventsGroupId,
    epoch: myGroupEventsEpoch,
  }
  setMyGroupEventsState({
    ...myGroupEventsState,
    busyIds: [...myGroupEventsState.busyIds, eventId],
  })
  try {
    const updated = await respondToGroupEvent(eventId, decision)
    if (!isMyGroupEventsCurrent(ctx)) return { status: 'stale' }
    setMyGroupEventsState({
      ...myGroupEventsState,
      busyIds: myGroupEventsState.busyIds.filter((id) => id !== eventId),
      items: myGroupEventsState.items.map((item) =>
        item.id === eventId
          ? {
              ...item,
              myResponse: updated.myResponse ?? item.myResponse,
              status: updated.status ?? item.status,
            }
          : item,
      ),
    })
    if (manageGroupId !== null && manageGroupId === ctx.groupId) {
      refreshGroupEventsManage(manageState.page)
    }
    return { status: 'ok', event: updated }
  } catch (error) {
    if (!isMyGroupEventsCurrent(ctx)) return { status: 'stale' }
    setMyGroupEventsState({
      ...myGroupEventsState,
      busyIds: myGroupEventsState.busyIds.filter((id) => id !== eventId),
    })
    const reason = error instanceof ApiError ? conflictReasonOf(error.data) : undefined
    if (
      error instanceof ApiError &&
      (error.status === 403 || error.status === 404 || error.status === 409)
    ) {
      void fetchMyGroupEventsPage(ctx, myGroupEventsState.page)
    }
    return { status: 'error', message: eventActionErrorMessage(error, 'respond', reason), reason }
  }
}

export function useMyGroupEventsInGroup(): GroupEventInboxState {
  return useSyncExternalStore(
    (l) => {
      myGroupEventsListeners.add(l)
      return () => myGroupEventsListeners.delete(l)
    },
    () => myGroupEventsState,
  )
}

export function getMyGroupEventsInGroupSnapshot(): GroupEventInboxState {
  return myGroupEventsState
}

// ---------- 4. Helpers for create availability re-check & error messages ----------

export function eventActionErrorMessage(
  error: unknown,
  action: 'respond' | 'cancel',
  reason?: string,
): string {
  if (!(error instanceof ApiError)) {
    return i18n.t('groupEventsStore.khongKetNoiDuocMay')
  }
  if (action === 'respond') {
    if (reason === 'BUSY_CONFLICT') {
      return i18n.t('groupEventsStore.banCoLichBanTrung')
    }
    if (reason === 'EVENT_STARTED') {
      // Audit TGE-11: ACCEPT only before the start; DECLINE stays possible until the end.
      return i18n.t('groupEventsStore.suKienDaBatDau')
    }
    if (error.status === 409 || error.code === 'DATA_CONFLICT') {
      return i18n.t('groupEventsStore.suKienDaBiHuy')
    }
    if (error.status === 403 || error.code === 'FORBIDDEN') {
      return i18n.t('groupEventsStore.banKhongConQuyenPhan')
    }
    if (error.status === 404) {
      return i18n.t('groupEventsStore.khongTimThaySuKien')
    }
    return i18n.t('groupEventsStore.khongPhanHoiDuocSu', { errorStatus: error.status })
  }
  if (error.status === 403 || error.code === 'FORBIDDEN') {
    return i18n.t('groupEventsStore.chiTruongNhomHienTai')
  }
  if (error.status === 409 || error.code === 'DATA_CONFLICT') {
    return i18n.t('groupEventsStore.khongTheHuySuKien')
  }
  if (error.status === 404) {
    return i18n.t('groupEventsStore.khongTimThaySuKien')
  }
  return i18n.t('groupEventsStore.khongHuyDuocSuKien', { errorStatus: error.status })
}

/**
 * Fetches a fresh availability check for the exact `{ startAt, endAt, inviteeIds }` combination.
 * Never reuses availability from another slot or silently switches to a nearby occurrence.
 */
export async function refreshExactSlotAvailability(
  groupId: number,
  startAt: string,
  endAt: string,
  inviteeIds: readonly number[],
  accountZone: string,
): Promise<ExpectedParticipant[] | null> {
  const startMs = Date.parse(startAt)
  const endMs = Date.parse(endAt)
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    startMs >= endMs ||
    inviteeIds.length === 0
  ) {
    return null
  }
  const zone = resolveTimeZone(accountZone)
  const localStart = toZonedLocalInput(startAt, zone)
  if (!localStart) return null
  const localDate = localStart.slice(0, 10)
  const localTime = localStart.slice(11, 16)
  const durationMinutes = Math.round((endMs - startMs) / 60_000)

  const res = await findCommonTimes(groupId, {
    startDate: localDate,
    endDate: localDate,
    durationMinutes,
    preferredDate: localDate,
    preferredTime: localTime,
    participantIds: [...inviteeIds],
    exactPage: 0,
    alternativePage: 0,
  })

  for (const exact of res.exactResults ?? []) {
    for (const occ of exact.occurrences ?? []) {
      if (occ.startAt === startAt && occ.endAt === endAt && Array.isArray(occ.participants)) {
        return occ.participants
          .filter(
            (p): p is { userId: number; status: 'AVAILABLE' | 'UNCONFIRMED' } =>
              typeof p.userId === 'number' &&
              (p.status === 'AVAILABLE' || p.status === 'UNCONFIRMED'),
          )
          .map((p) => ({ userId: p.userId, status: p.status }))
      }
    }
  }
  return null
}
