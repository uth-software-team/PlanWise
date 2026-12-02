import { useSyncExternalStore } from 'react'

import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'

import {
  findCommonTimes,
  type AlternativeCluster,
  type CommonTimesRequest,
  type ExactResult,
} from './api/availabilityApi'

/**
 * Upgraded Common-times search store (POST /v1/groups/{id}/availability/common-times) following B2 rules:
 * - Drops late responses after token, group, close, filter/input changes (`inputVersion`), or pagination changes.
 * - Supports 7 exact dates and 5 alternative clusters per page with "Xem thêm" (`loadMoreExact`, `loadMoreAlternatives`).
 */
export type CommonTimesData = {
  timezone: string | undefined
  participantCount: number
  exactResults: ExactResult[]
  exactPage: number
  exactTotal: number
  alternativeClusters: AlternativeCluster[]
  alternativePage: number
  alternativeTotal: number
}

export type CommonTimesState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  loadingMore: 'exact' | 'alternative' | null
  data: CommonTimesData | null
  searchedParams: CommonTimesRequest | null
  errorCode?: 'FORBIDDEN' | 'RESOURCE_NOT_FOUND' | 'INVALID_INPUT' | 'INVALID_TIME_RANGE' | 'OTHER'
  fieldErrors: Record<string, string>
  error?: unknown
}

type Context = { token: string | null; groupId: number; epoch: number }

let openGroupId: number | null = null
let boundToken: string | null = null
let epoch = 0
let latest = 0
let inputVersion = 0

const IDLE: CommonTimesState = {
  status: 'idle',
  loadingMore: null,
  data: null,
  searchedParams: null,
  fieldErrors: {},
}
let state: CommonTimesState = IDLE
const listeners = new Set<() => void>()
let unsubscribeToken: (() => void) | null = null

function setState(next: CommonTimesState): void {
  state = next
  listeners.forEach((listener) => listener())
}

function currentContext(groupId: number): Context {
  return { token: getToken(), groupId, epoch }
}

function isCurrent(ctx: Context): boolean {
  return getToken() === ctx.token && openGroupId === ctx.groupId && epoch === ctx.epoch
}

function errorCodeOf(error: unknown): NonNullable<CommonTimesState['errorCode']> {
  if (error instanceof ApiError) {
    if (error.code === 'FORBIDDEN' || error.status === 403) return 'FORBIDDEN'
    if (error.code === 'RESOURCE_NOT_FOUND' || error.status === 404) return 'RESOURCE_NOT_FOUND'
    if (error.code === 'INVALID_TIME_RANGE') return 'INVALID_TIME_RANGE'
    if (error.code === 'INVALID_INPUT' || error.status === 400) return 'INVALID_INPUT'
  }
  return 'OTHER'
}

function reset(): void {
  epoch += 1
  inputVersion += 1
  boundToken = getToken()
  setState(IDLE)
}

function onTokenChange(): void {
  if (openGroupId !== null && getToken() !== boundToken) reset()
}

export function openCommonTimes(groupId: number): () => void {
  openGroupId = groupId
  if (!unsubscribeToken) unsubscribeToken = subscribeToken(onTokenChange)
  reset()
  return closeCommonTimes
}

export function closeCommonTimes(): void {
  openGroupId = null
  epoch += 1
  inputVersion += 1
  if (unsubscribeToken) {
    unsubscribeToken()
    unsubscribeToken = null
  }
  setState(IDLE)
}

/**
 * Called whenever search inputs or participant selection change.
 * Invalidates in-flight requests and clears stale results so they are never shown as current.
 */
export function invalidateCommonTimes(): void {
  if (openGroupId === null) return
  inputVersion += 1
  if (state.status !== 'idle' || state.data !== null || state.error !== undefined) {
    setState(IDLE)
  }
}

/** Explicit search submit for POST /v1/groups/{id}/availability/common-times (resets to page 0). */
export async function searchCommonTimes(params: CommonTimesRequest): Promise<void> {
  const groupId = openGroupId
  if (groupId === null || !getToken()) return
  const ctx = currentContext(groupId)
  const id = ++latest
  const version = inputVersion
  const requestBody: CommonTimesRequest = {
    ...params,
    exactPage: 0,
    alternativePage: 0,
  }

  setState({
    status: 'loading',
    loadingMore: null,
    data: null,
    searchedParams: requestBody,
    fieldErrors: {},
  })

  try {
    const result = await findCommonTimes(ctx.groupId, requestBody)
    if (!isCurrent(ctx) || id !== latest || version !== inputVersion) return
    if (
      !result ||
      (!Array.isArray(result.exactResults) && !Array.isArray(result.alternativeClusters))
    ) {
      throw new Error('Unreadable common-times response')
    }
    setState({
      status: 'ready',
      loadingMore: null,
      data: {
        timezone: result.timezone,
        participantCount: result.participantCount ?? params.participantIds.length,
        exactResults: result.exactResults ?? [],
        exactPage: result.exactPage ?? 0,
        exactTotal: result.exactTotal ?? result.exactResults?.length ?? 0,
        alternativeClusters: result.alternativeClusters ?? [],
        alternativePage: result.alternativePage ?? 0,
        alternativeTotal: result.alternativeTotal ?? result.alternativeClusters?.length ?? 0,
      },
      searchedParams: requestBody,
      fieldErrors: {},
    })
  } catch (error) {
    if (!isCurrent(ctx) || id !== latest || version !== inputVersion) return
    setState({
      status: 'error',
      loadingMore: null,
      data: null,
      searchedParams: requestBody,
      errorCode: errorCodeOf(error),
      fieldErrors: error instanceof ApiError ? error.fieldErrors : {},
      error,
    })
  }
}

/** Loads the next page of exactResults or alternativeClusters without changing filters. */
export async function loadMoreCommonTimes(kind: 'exact' | 'alternative'): Promise<void> {
  const groupId = openGroupId
  if (
    groupId === null ||
    !getToken() ||
    state.status !== 'ready' ||
    !state.data ||
    !state.searchedParams
  ) {
    return
  }
  if (state.loadingMore !== null) return
  const currentData = state.data
  const nextExactPage = kind === 'exact' ? currentData.exactPage + 1 : currentData.exactPage
  const nextAltPage =
    kind === 'alternative' ? currentData.alternativePage + 1 : currentData.alternativePage

  const ctx = currentContext(groupId)
  const id = ++latest
  const version = inputVersion
  const requestBody: CommonTimesRequest = {
    ...state.searchedParams,
    exactPage: nextExactPage,
    alternativePage: nextAltPage,
  }

  setState({ ...state, loadingMore: kind })

  try {
    const result = await findCommonTimes(ctx.groupId, requestBody)
    if (!isCurrent(ctx) || id !== latest || version !== inputVersion) return
    const nextExact =
      kind === 'exact'
        ? [...currentData.exactResults, ...(result.exactResults ?? [])]
        : currentData.exactResults
    const nextAlt =
      kind === 'alternative'
        ? [...currentData.alternativeClusters, ...(result.alternativeClusters ?? [])]
        : currentData.alternativeClusters

    setState({
      status: 'ready',
      loadingMore: null,
      data: {
        timezone: result.timezone ?? currentData.timezone,
        participantCount: result.participantCount ?? currentData.participantCount,
        exactResults: nextExact,
        exactPage: kind === 'exact' ? (result.exactPage ?? nextExactPage) : currentData.exactPage,
        exactTotal: result.exactTotal ?? currentData.exactTotal,
        alternativeClusters: nextAlt,
        alternativePage:
          kind === 'alternative'
            ? (result.alternativePage ?? nextAltPage)
            : currentData.alternativePage,
        alternativeTotal: result.alternativeTotal ?? currentData.alternativeTotal,
      },
      searchedParams: requestBody,
      fieldErrors: {},
    })
  } catch (error) {
    if (!isCurrent(ctx) || id !== latest || version !== inputVersion) return
    setState({
      ...state,
      loadingMore: null,
      errorCode: errorCodeOf(error),
      error,
    })
  }
}

export function subscribeCommonTimes(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getCommonTimesSnapshot(): CommonTimesState {
  return state
}

export function useCommonTimes(): CommonTimesState {
  return useSyncExternalStore(subscribeCommonTimes, getCommonTimesSnapshot)
}
