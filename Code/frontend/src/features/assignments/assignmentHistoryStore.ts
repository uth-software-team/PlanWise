import i18n from 'i18next'
import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import {
  HISTORY_PAGE_SIZE,
  isValidAssignmentId,
  listGroupAssignmentHistory,
  listMyAssignmentHistory,
  type AssignmentHistoryItem,
  type AssignmentHistoryPage,
} from './api/assignmentsApi'

export type HistoryErrorCode = 'FORBIDDEN' | 'RESOURCE_NOT_FOUND' | 'OTHER'

export type HistoryState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  items: AssignmentHistoryItem[]
  page: number
  size: number
  totalPages: number
  totalElements: number
  errorCode?: HistoryErrorCode
  error?: unknown
}

const INITIAL_STATE: HistoryState = {
  status: 'idle',
  items: [],
  page: 0,
  size: HISTORY_PAGE_SIZE,
  totalPages: 0,
  totalElements: 0,
}

function errorCodeOf(error: unknown): HistoryErrorCode {
  if (error instanceof ApiError) {
    if (error.status === 403 || error.code === 'FORBIDDEN') return 'FORBIDDEN'
    if (error.status === 404 || error.code === 'RESOURCE_NOT_FOUND') return 'RESOURCE_NOT_FOUND'
  }
  return 'OTHER'
}

// ---------- Personal history store (GET /v1/assignments/history) ----------

type MyContext = { token: string; epoch: number }

let myOpen = false
let myBoundToken: string | null = null
let myEpoch = 0
let myLatestGet = 0
let mySnapshot: HistoryState = INITIAL_STATE
let myUnsubscribeToken: (() => void) | null = null
const myListeners = new Set<() => void>()

function setMySnapshot(next: HistoryState): void {
  mySnapshot = next
  myListeners.forEach((listener) => listener())
}

function currentMyContext(): MyContext | null {
  const token = getToken()
  return myOpen && token ? { token, epoch: myEpoch } : null
}

function isMyCurrent(ctx: MyContext): boolean {
  return myOpen && getToken() === ctx.token && myEpoch === ctx.epoch
}

async function loadMyPage(ctx: MyContext, page: number, size: number): Promise<void> {
  const id = ++myLatestGet
  setMySnapshot({
    ...mySnapshot,
    status: 'loading',
    page,
    size,
    errorCode: undefined,
    error: undefined,
  })
  try {
    const data: AssignmentHistoryPage = await listMyAssignmentHistory(page, size)
    if (!isMyCurrent(ctx) || id !== myLatestGet) return
    if (!data || !Array.isArray(data.content)) throw new Error('Unreadable assignment history')
    setMySnapshot({
      status: 'ready',
      items: data.content,
      page: Number.isSafeInteger(data.page) ? (data.page as number) : page,
      size: Number.isSafeInteger(data.size) ? (data.size as number) : size,
      totalPages: Number.isSafeInteger(data.totalPages) ? (data.totalPages as number) : 0,
      totalElements: Number.isSafeInteger(data.totalElements) ? (data.totalElements as number) : 0,
    })
  } catch (error) {
    if (!isMyCurrent(ctx) || id !== myLatestGet) return
    const errorCode = errorCodeOf(error)
    setMySnapshot({
      ...mySnapshot,
      status: 'error',
      items: errorCode === 'FORBIDDEN' ? [] : mySnapshot.items,
      errorCode,
      error,
    })
  }
}

function resetMyHistory(): void {
  myEpoch += 1
  myBoundToken = getToken()
  setMySnapshot(INITIAL_STATE)
  const ctx = currentMyContext()
  if (ctx) void loadMyPage(ctx, 0, HISTORY_PAGE_SIZE)
}

export function openMyHistory(size = HISTORY_PAGE_SIZE): () => void {
  myOpen = true
  if (!myUnsubscribeToken) {
    myUnsubscribeToken = subscribeToken(() => {
      if (myOpen && getToken() !== myBoundToken) resetMyHistory()
    })
  }
  myEpoch += 1
  myBoundToken = getToken()
  setMySnapshot({ ...INITIAL_STATE, size })
  const ctx = currentMyContext()
  if (ctx) void loadMyPage(ctx, 0, size)
  return closeMyHistory
}

export function closeMyHistory(): void {
  myOpen = false
  myEpoch += 1
  if (myUnsubscribeToken) {
    myUnsubscribeToken()
    myUnsubscribeToken = null
  }
  setMySnapshot(INITIAL_STATE)
}

export function goToMyHistoryPage(page: number): void {
  const ctx = currentMyContext()
  if (!ctx || !Number.isSafeInteger(page) || page < 0) return
  void loadMyPage(ctx, page, mySnapshot.size)
}

export function reloadMyHistory(): void {
  const ctx = currentMyContext()
  if (!ctx) return
  void loadMyPage(ctx, mySnapshot.page, mySnapshot.size)
}

export function getMyHistorySnapshot(): HistoryState {
  return mySnapshot
}

export function useMyHistory(): HistoryState {
  return useSyncExternalStore((listener) => {
    myListeners.add(listener)
    return () => myListeners.delete(listener)
  }, getMyHistorySnapshot)
}

// ---------- Group history store (GET /v1/groups/{groupId}/assignment-history, LEADER only) ----------

type GroupContext = { token: string; groupId: number; epoch: number }

let groupOpenId: number | null = null
let groupBoundToken: string | null = null
let groupEpoch = 0
let groupLatestGet = 0
let groupSnapshot: HistoryState = INITIAL_STATE
let groupUnsubscribeToken: (() => void) | null = null
const groupListeners = new Set<() => void>()

function setGroupSnapshot(next: HistoryState): void {
  groupSnapshot = next
  groupListeners.forEach((listener) => listener())
}

function currentGroupContext(): GroupContext | null {
  const token = getToken()
  return groupOpenId !== null && token ? { token, groupId: groupOpenId, epoch: groupEpoch } : null
}

function isGroupCurrent(ctx: GroupContext): boolean {
  return groupOpenId === ctx.groupId && getToken() === ctx.token && groupEpoch === ctx.epoch
}

async function loadGroupPage(ctx: GroupContext, page: number, size: number): Promise<void> {
  const id = ++groupLatestGet
  setGroupSnapshot({
    ...groupSnapshot,
    status: 'loading',
    page,
    size,
    errorCode: undefined,
    error: undefined,
  })
  try {
    const data: AssignmentHistoryPage = await listGroupAssignmentHistory(ctx.groupId, page, size)
    if (!isGroupCurrent(ctx) || id !== groupLatestGet) return
    if (!data || !Array.isArray(data.content))
      throw new Error('Unreadable group assignment history')
    setGroupSnapshot({
      status: 'ready',
      items: data.content,
      page: Number.isSafeInteger(data.page) ? (data.page as number) : page,
      size: Number.isSafeInteger(data.size) ? (data.size as number) : size,
      totalPages: Number.isSafeInteger(data.totalPages) ? (data.totalPages as number) : 0,
      totalElements: Number.isSafeInteger(data.totalElements) ? (data.totalElements as number) : 0,
    })
  } catch (error) {
    if (!isGroupCurrent(ctx) || id !== groupLatestGet) return
    const errorCode = errorCodeOf(error)
    const clear = errorCode === 'FORBIDDEN' || errorCode === 'RESOURCE_NOT_FOUND'
    setGroupSnapshot({
      ...groupSnapshot,
      status: 'error',
      items: clear ? [] : groupSnapshot.items,
      errorCode,
      error,
    })
  }
}

function resetGroupHistory(): void {
  groupEpoch += 1
  groupBoundToken = getToken()
  setGroupSnapshot(INITIAL_STATE)
  const ctx = currentGroupContext()
  if (ctx) void loadGroupPage(ctx, 0, HISTORY_PAGE_SIZE)
}

export function openGroupHistory(groupId: number, size = HISTORY_PAGE_SIZE): () => void {
  groupOpenId = groupId
  if (!groupUnsubscribeToken) {
    groupUnsubscribeToken = subscribeToken(() => {
      if (groupOpenId !== null && getToken() !== groupBoundToken) resetGroupHistory()
    })
  }
  groupEpoch += 1
  groupBoundToken = getToken()
  setGroupSnapshot({ ...INITIAL_STATE, size })
  const ctx = currentGroupContext()
  if (ctx) void loadGroupPage(ctx, 0, size)
  return closeGroupHistory
}

export function closeGroupHistory(): void {
  groupOpenId = null
  groupEpoch += 1
  if (groupUnsubscribeToken) {
    groupUnsubscribeToken()
    groupUnsubscribeToken = null
  }
  setGroupSnapshot(INITIAL_STATE)
}

export function goToGroupHistoryPage(page: number): void {
  const ctx = currentGroupContext()
  if (!ctx || !Number.isSafeInteger(page) || page < 0) return
  void loadGroupPage(ctx, page, groupSnapshot.size)
}

export function reloadGroupHistory(): void {
  const ctx = currentGroupContext()
  if (!ctx) return
  void loadGroupPage(ctx, groupSnapshot.page, groupSnapshot.size)
}

export function getGroupHistorySnapshot(): HistoryState {
  return groupSnapshot
}

export function useGroupHistory(): HistoryState {
  return useSyncExternalStore((listener) => {
    groupListeners.add(listener)
    return () => groupListeners.delete(listener)
  }, getGroupHistorySnapshot)
}

// ---------- Pure display helpers ----------

export const HISTORY_EVENT_LABEL: Record<string, string> = {
  get CREATED() {
    return i18n.t('assignmentHistoryStore.giaoViec')
  },
  get ACCEPTED() {
    return i18n.t('assignmentHistoryStore.daNhanViec')
  },
  get DECLINED() {
    return i18n.t('assignmentHistoryStore.tuChoiViec')
  },
  get REVOKED() {
    return i18n.t('assignmentHistoryStore.thuHoiPhanCong')
  },
  get TASK_COMPLETED() {
    return i18n.t('assignmentHistoryStore.hoanThanhCongViec')
  },
  get TASK_REOPENED() {
    return i18n.t('assignmentHistoryStore.moLaiCongViec')
  },
  get TASK_CANCELLED() {
    return i18n.t('assignmentHistoryStore.huyCongViec')
  },
  get SESSION_COMPLETED() {
    return i18n.t('assignmentHistoryStore.hoanThanhPhienLamViec')
  },
  get MEMBERSHIP_ENDED() {
    return i18n.t('assignmentHistoryStore.ketThucTuCachThanh')
  },
  /** PR-T04 (Q14): the task got its first subtask; its not-ended sessions were cancelled, nobody notified. */
  get TASK_BECAME_PARENT() {
    return i18n.t('groupTaskHierarchy.historyBecameParent')
  },
}

export const HISTORY_REASON_LABEL: Record<string, string> = {
  get LEADER_REVOKED() {
    return i18n.t('assignmentHistoryStore.truongNhomThuHoi')
  },
  get MEMBERSHIP_ENDED() {
    return i18n.t('assignmentHistoryStore.roiHoacBiXoaKhoi')
  },
  get TASK_CANCELLED() {
    return i18n.t('assignmentHistoryStore.congViecBiHuy')
  },
  get TASK_REOPENED() {
    return i18n.t('assignmentHistoryStore.congViecDuocMoLai')
  },
  get LEGACY_INELIGIBLE() {
    return i18n.t('assignmentHistoryStore.duLieuCuKhongDu')
  },
  get DECLINED() {
    return i18n.t('assignmentHistoryStore.nguoiDuocGiaoTuChoi')
  },
}

export const HISTORY_ACTOR_LABEL: Record<string, string> = {
  get LEADER() {
    return i18n.t('assignmentHistoryStore.truongNhom')
  },
  get ASSIGNEE() {
    return i18n.t('assignmentHistoryStore.nguoiDuocGiao')
  },
  get SYSTEM() {
    return i18n.t('assignmentHistoryStore.heThong')
  },
  get UNKNOWN() {
    return i18n.t('assignmentHistoryStore.khongRo')
  },
}

export function historyEventLabel(eventType: string | undefined): string {
  return (
    HISTORY_EVENT_LABEL[eventType ?? ''] ?? eventType ?? i18n.t('assignmentHistoryStore.suKien')
  )
}

export function historyReasonLabel(reasonCode: string | undefined): string | null {
  if (!reasonCode) return null
  return HISTORY_REASON_LABEL[reasonCode] ?? reasonCode
}

export function historyActorLabel(actorType: string | undefined): string {
  return (
    HISTORY_ACTOR_LABEL[actorType ?? ''] ?? actorType ?? i18n.t('assignmentHistoryStore.khongRo')
  )
}

export function historyTaskTitleOf(
  item: Pick<AssignmentHistoryItem, 'snapshotAvailable' | 'taskTitle'>,
): string {
  if (item.snapshotAvailable === false) return i18n.t('assignmentHistoryStore.missingSnapshot')
  const title = item.taskTitle?.trim()
  return title ? title : i18n.t('assignmentHistoryStore.missingSnapshot')
}

export function historyGroupNameOf(
  item: Pick<AssignmentHistoryItem, 'snapshotAvailable' | 'groupName'>,
): string {
  if (item.snapshotAvailable === false) return i18n.t('assignmentHistoryStore.missingSnapshot')
  const name = item.groupName?.trim()
  return name ? name : i18n.t('assignmentHistoryStore.missingSnapshot')
}

/**
 * Returns a live Task link ONLY when the backend explicitly sets `canOpen: true`
 * and both `groupId` and `taskId` are valid positive IDs.
 */
export function historyLiveTaskLink(
  item: Pick<AssignmentHistoryItem, 'canOpen' | 'groupId' | 'taskId'>,
): string | null {
  if (item.canOpen !== true) return null
  if (!isValidAssignmentId(item.groupId) || !isValidAssignmentId(item.taskId)) return null
  return `/groups/${item.groupId}?taskId=${item.taskId}`
}
