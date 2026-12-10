import i18n from 'i18next'
import { ApiError, apiRequest, getAuthToken, type ConflictErrorDto } from '@/lib/apiClient'
import { checkServerZone, isBeforePlannedEnd, type CompletableSession } from '../calendarTime'
import type {
  AlternativesRequest,
  AlternativesResponse,
  CalendarConflict,
  CalendarData,
  CalendarFixedEvent,
  CalendarGroupEvent,
  CalendarResponse,
  CommittedSession,
  ConfirmPreviewResponse,
  ConfirmReplacement,
  ConfirmRequest,
  GenerateScheduleRequest,
  ManualSessionRequest,
  ManualSessionResponse,
  ManualTaskSessionRequest,
  ProposalBatchResponse,
  ProposedSession,
  ScheduleConflictDetail,
  ScheduleGridSession,
  SessionCompleteRequest,
  SessionEditRequest,
  SessionMoveRequest,
  SessionWarning,
} from '../types'

const COMMITTED_STATUSES: ReadonlySet<string> = new Set<CommittedSession['status']>([
  'CONFIRMED',
  'COMPLETED',
])

const CONFLICT_REASON_LABEL: Record<string, string> = {
  get SESSION_OVERLAP() {
    return i18n.t('scheduleApi.trungGioVoiPhienLich')
  },
  get FIXED_EVENT_OVERLAP() {
    return i18n.t('scheduleApi.trungGioVoiSuKien')
  },
  get OUTSIDE_AVAILABILITY() {
    return i18n.t('scheduleApi.namNgoaiKhungGioRanh')
  },
  get PAST_TIME() {
    return i18n.t('scheduleApi.thoiGianPhienDaQua')
  },
  get DEADLINE_EXCEEDED() {
    return i18n.t('scheduleApi.vuotQuaHanChotCua')
  },
  get DURATION_EXCEEDED() {
    return i18n.t('scheduleApi.tongThoiLuongVuotQua')
  },
  get TASK_NOT_SCHEDULABLE() {
    return i18n.t('scheduleApi.congViecKhongConDu')
  },
  get INVALID_TIME_RANGE() {
    return i18n.t('scheduleApi.khoangThoiGianKhongHop')
  },
}

const CONFLICT_CAUSE_LABEL: Record<string, string> = {
  get TASK_UPDATE() {
    return i18n.t('scheduleApi.doCongViecDuocCap')
  },
  get FIXED_EVENT() {
    return i18n.t('scheduleApi.doSuKienCoDinh')
  },
  get AVAILABILITY() {
    return i18n.t('scheduleApi.doKhungGioRanhThay')
  },
  get TIMEZONE() {
    return i18n.t('scheduleApi.doMuiGioTaiKhoan')
  },
}

export function formatConflictReason(reasonCode: string | undefined, cause?: string): string {
  const reason = reasonCode
    ? (CONFLICT_REASON_LABEL[reasonCode] ?? reasonCode)
    : i18n.t('scheduleApi.xungDotLich')
  const causeLabel = cause ? CONFLICT_CAUSE_LABEL[cause] : undefined
  return causeLabel ? `${reason} (${causeLabel})` : reason
}

function readCalendarConflict(raw: unknown): CalendarConflict | null {
  if (typeof raw !== 'object' || raw === null) return null
  const c = raw as Record<string, unknown>
  if (
    typeof c.conflictId !== 'number' ||
    !Number.isSafeInteger(c.conflictId) ||
    typeof c.sessionId !== 'number' ||
    !Number.isSafeInteger(c.sessionId) ||
    typeof c.taskId !== 'number' ||
    !Number.isSafeInteger(c.taskId) ||
    typeof c.reasonCode !== 'string'
  ) {
    return null
  }
  return {
    conflictId: c.conflictId,
    sessionId: c.sessionId,
    taskId: c.taskId,
    reasonCode: c.reasonCode,
    cause: typeof c.cause === 'string' ? c.cause : '',
    detectedAt: typeof c.detectedAt === 'string' ? c.detectedAt : '',
  }
}

function readConflictDetail(raw: unknown): ScheduleConflictDetail {
  if (typeof raw !== 'object' || raw === null) throw new Error('Unreadable schedule conflict')
  const c = raw as Record<string, unknown>
  if (
    typeof c.id !== 'number' ||
    !Number.isSafeInteger(c.id) ||
    (c.status !== 'ACTIVE' && c.status !== 'RESOLVED') ||
    typeof c.reasonCode !== 'string' ||
    typeof c.sessionId !== 'number' ||
    !Number.isSafeInteger(c.sessionId) ||
    typeof c.taskId !== 'number' ||
    !Number.isSafeInteger(c.taskId)
  ) {
    throw new Error('Unreadable schedule conflict')
  }
  return {
    id: c.id,
    status: c.status,
    reasonCode: c.reasonCode,
    cause: typeof c.cause === 'string' ? c.cause : '',
    sessionId: c.sessionId,
    taskId: c.taskId,
    taskTitle: typeof c.taskTitle === 'string' ? c.taskTitle : null,
    sessionStartAt: typeof c.sessionStartAt === 'string' ? c.sessionStartAt : null,
    sessionEndAt: typeof c.sessionEndAt === 'string' ? c.sessionEndAt : null,
    sessionStatus:
      c.sessionStatus === 'PROPOSED' ||
      c.sessionStatus === 'CONFIRMED' ||
      c.sessionStatus === 'COMPLETED' ||
      c.sessionStatus === 'CANCELLED'
        ? c.sessionStatus
        : null,
    detectedAt: typeof c.detectedAt === 'string' ? c.detectedAt : null,
    resolvedAt: typeof c.resolvedAt === 'string' ? c.resolvedAt : null,
  }
}

function readFixedEvent(raw: unknown): CalendarFixedEvent | null {
  if (typeof raw !== 'object' || raw === null) return null
  const e = raw as Record<string, unknown>
  if (typeof e.fixedEventId !== 'number' || !Number.isFinite(e.fixedEventId)) return null
  if (typeof e.title !== 'string') return null
  if (
    e.recurrenceType !== 'ONCE' &&
    e.recurrenceType !== 'WEEKLY' &&
    e.recurrenceType !== 'CUSTOM'
  ) {
    return null
  }
  if (typeof e.startAt !== 'string' || typeof e.endAt !== 'string') return null
  const start = Date.parse(e.startAt)
  const end = Date.parse(e.endAt)
  if (Number.isNaN(start) || Number.isNaN(end) || start >= end) return null
  return {
    fixedEventId: e.fixedEventId,
    title: e.title,
    recurrenceType: e.recurrenceType,
    startAt: e.startAt,
    endAt: e.endAt,
    occurrenceKey: typeof e.occurrenceKey === 'string' ? e.occurrenceKey : null,
    location: typeof e.location === 'string' ? e.location : null,
    url: typeof e.url === 'string' ? e.url : null,
  }
}

function readGroupEvent(raw: unknown): CalendarGroupEvent | null {
  if (typeof raw !== 'object' || raw === null) return null
  const e = raw as Record<string, unknown>
  if (typeof e.eventId !== 'number' || !Number.isFinite(e.eventId)) return null
  if (typeof e.title !== 'string') return null
  if (typeof e.startAt !== 'string' || typeof e.endAt !== 'string') return null
  const start = Date.parse(e.startAt)
  const end = Date.parse(e.endAt)
  if (Number.isNaN(start) || Number.isNaN(end) || start >= end) return null
  return {
    eventId: e.eventId,
    groupId: typeof e.groupId === 'number' && Number.isFinite(e.groupId) ? e.groupId : null,
    title: e.title,
    startAt: e.startAt,
    endAt: e.endAt,
  }
}

export const scheduleApi = {
  generateProposal(request: GenerateScheduleRequest): Promise<ProposalBatchResponse> {
    return apiRequest<ProposalBatchResponse>('/schedules/generate', {
      method: 'POST',
      body: JSON.stringify(request),
    })
  },

  getProposal(proposalId: number): Promise<ProposalBatchResponse> {
    return apiRequest<ProposalBatchResponse>(`/schedules/proposals/${proposalId}`)
  },

  discardProposal(proposalId: number, version: number): Promise<void> {
    return apiRequest<void>(`/schedules/proposals/${proposalId}?version=${version}`, {
      method: 'DELETE',
    })
  },

  editSession(sessionId: number, request: SessionEditRequest): Promise<ProposalBatchResponse> {
    return apiRequest<ProposalBatchResponse>(`/schedules/sessions/${sessionId}`, {
      method: 'PUT',
      body: JSON.stringify(request),
    })
  },

  deleteSession(sessionId: number, version: number): Promise<ProposalBatchResponse> {
    return apiRequest<ProposalBatchResponse>(
      `/schedules/sessions/${sessionId}?version=${version}`,
      {
        method: 'DELETE',
      },
    )
  },

  confirmProposal(proposalId: number, request: ConfirmRequest): Promise<ProposalBatchResponse> {
    return apiRequest<ProposalBatchResponse>(`/schedules/${proposalId}/confirm`, {
      method: 'POST',
      body: JSON.stringify(request),
    })
  },

  previewConfirm(proposalId: number, request: ConfirmRequest): Promise<ConfirmPreviewResponse> {
    return apiRequest<ConfirmPreviewResponse>(`/schedules/${proposalId}/confirm-preview`, {
      method: 'POST',
      body: JSON.stringify(request),
    })
  },

  findAlternatives(request: AlternativesRequest): Promise<AlternativesResponse> {
    return apiRequest<AlternativesResponse>('/schedules/alternatives', {
      method: 'POST',
      body: JSON.stringify(request),
    })
  },

  placeManualSession(request: ManualSessionRequest): Promise<ManualSessionResponse> {
    return apiRequest<ManualSessionResponse>('/schedules/sessions', {
      method: 'POST',
      body: JSON.stringify(request),
    })
  },

  createManualTaskWithSession(request: ManualTaskSessionRequest): Promise<ManualSessionResponse> {
    return apiRequest<ManualSessionResponse>('/schedules/manual-tasks', {
      method: 'POST',
      body: JSON.stringify(request),
    })
  },

  moveConfirmedSession(
    sessionId: number,
    request: SessionMoveRequest,
  ): Promise<ManualSessionResponse> {
    return apiRequest<ManualSessionResponse>(`/schedules/sessions/${sessionId}`, {
      method: 'PATCH',
      body: JSON.stringify(request),
    })
  },

  completeSession(sessionId: number, request: SessionCompleteRequest): Promise<ProposedSession> {
    return apiRequest<ProposedSession>(`/schedules/sessions/${sessionId}/complete`, {
      method: 'POST',
      body: JSON.stringify(request),
    })
  },

  /** GET /v1/schedules/conflicts/{id} (200): owner-only conflict detail (ACTIVE or RESOLVED); 404 otherwise. */
  async getScheduleConflict(conflictId: number): Promise<ScheduleConflictDetail> {
    const raw = await apiRequest<unknown>(`/schedules/conflicts/${conflictId}`)
    return readConflictDetail(raw)
  },

  /**
   * GET /v1/calendar for [start, end): the fixed-event occurrences (ONCE and WEEKLY, already expanded by the
   * backend), the CONFIRMED and COMPLETED sessions, active conflicts, and the zone the server used.
   */
  async getCalendar(startIso: string, endIso: string): Promise<CalendarData> {
    const params = new URLSearchParams({ start: startIso, end: endIso })
    const calendar = await apiRequest<CalendarResponse>(`/calendar?${params.toString()}`)
    const sessions = (calendar?.sessions ?? []).flatMap((s) => {
      if (!COMMITTED_STATUSES.has(s.status)) return []
      const version =
        typeof s.version === 'number' && Number.isSafeInteger(s.version) && s.version >= 0
          ? s.version
          : undefined
      return [
        {
          ...s,
          status: s.status as CommittedSession['status'],
          ...(version === undefined ? {} : { version }),
        },
      ]
    })
    const fixedEvents = (calendar?.fixedEvents ?? []).flatMap((raw) => {
      const event = readFixedEvent(raw)
      return event ? [event] : []
    })
    const groupEvents = (calendar?.groupEvents ?? []).flatMap((raw) => {
      const event = readGroupEvent(raw)
      return event ? [event] : []
    })
    const conflicts = (calendar?.conflicts ?? []).flatMap((raw) => {
      const conflict = readCalendarConflict(raw)
      return conflict ? [conflict] : []
    })
    const timezone = typeof calendar?.timezone === 'string' ? calendar.timezone : null
    return { sessions, fixedEvents, groupEvents, conflicts, timezone }
  },
}

// Same-tab recovery of the PROPOSED batch after a reload (option A): only the proposal ID is kept; the batch
// and its version are always re-read from GET /v1/schedules/proposals/{id}.
const ACTIVE_PROPOSAL_KEY = 'planwise.schedule.activeProposalId'

export const activeProposalStore = {
  read(): number | null {
    try {
      const raw = window.sessionStorage.getItem(ACTIVE_PROPOSAL_KEY)
      const id = raw === null ? NaN : Number(raw)
      return Number.isSafeInteger(id) && id > 0 ? id : null
    } catch {
      return null
    }
  },

  write(proposalId: number | null): void {
    try {
      if (proposalId === null) {
        window.sessionStorage.removeItem(ACTIVE_PROPOSAL_KEY)
      } else {
        window.sessionStorage.setItem(ACTIVE_PROPOSAL_KEY, String(proposalId))
      }
    } catch {
      // Storage unavailable: recovery after reload is simply skipped.
    }
  },
}

export type CalendarState =
  | { status: 'loading' }
  | {
      status: 'ready'
      sessions: CommittedSession[]
      fixedEvents: CalendarFixedEvent[]
      groupEvents: CalendarGroupEvent[]
      conflicts: CalendarConflict[]
    }
  /**
   * The Calendar request failed. `staleConflicts` keeps the ACTIVE conflicts of the last successful load of the same
   * range and zone (QA BUG-08): a failed refresh never presents a conflict as resolved; the page marks them outdated.
   */
  | { status: 'error'; message: string; staleConflicts: CalendarConflict[] }
  /** The server expanded the calendar in another zone than the range was computed for: nothing is shown. */
  | { status: 'zone-mismatch'; requested: string; server: string }
  /** The response carried no valid zone, so it cannot be checked: nothing is shown. */
  | { status: 'zone-unverifiable'; requested: string }

/**
 * Recovery after Confirm was rejected with 409 STALE_VERSION. `loading` and `failed` lock Confirm; `review` means a
 * newer PROPOSED version is shown and the user must look at it and Confirm again on purpose.
 */
export type StaleRecovery =
  | { phase: 'loading'; proposalId: number; rejectedVersion: number }
  | { phase: 'failed'; proposalId: number; rejectedVersion: number; message: string }
  | { phase: 'review'; proposalId: number; rejectedVersion: number }

export type ManualActionResult =
  | { ok: true; data: ManualSessionResponse }
  | {
      ok: false
      error: string
      fieldErrors: Record<string, string>
      staleVersion: boolean
    }

const WARNING_CODE_LABEL: Record<string, string> = {
  get SESSION_OVERLAP() {
    return i18n.t('scheduleApi.trungGioVoiPhienKhac')
  },
  get FIXED_EVENT_OVERLAP() {
    return i18n.t('scheduleApi.trungGioVoiSuKien2')
  },
  get OUTSIDE_AVAILABILITY() {
    return i18n.t('scheduleApi.ngoaiKhungGioRanh')
  },
  get DEADLINE_EXCEEDED() {
    return i18n.t('scheduleApi.sauHanChotCongViec')
  },
  get DURATION_EXCEEDED() {
    return i18n.t('scheduleApi.vuotThoiLuongUocTinh')
  },
}

export function formatSessionWarning(warning: SessionWarning): string {
  const label = WARNING_CODE_LABEL[warning.code] ?? warning.code
  return warning.message ? `${label}: ${warning.message}` : label
}

/** Everything the schedule page shows that comes from the server or from a schedule action. */
export interface ScheduleState {
  calendar: CalendarState
  proposal: ProposalBatchResponse | null
  proposalError: string | null
  /** A saved proposal ID is being re-read; "No sessions" must wait for it. */
  proposalRestoring: boolean
  staleRecovery: StaleRecovery | null
  /** Conflicts of the last rejected Confirm (409 CONSTRAINT_VIOLATION); cleared by the next successful Calendar load. */
  conflicts: ConflictErrorDto[]
  /** Conflicts of the last rejected session edit, shown in the edit form of that session (QA BUG-03). */
  sessionConflicts: ConflictErrorDto[]
  pageError: string | null
  generateError: string | null
  /** The last Generate failed with NO_AVAILABILITY_RULE (the form links to the rules, Phase 3 3.1). */
  generateNeedsRules: boolean
  sessionError: string | null
  earlyCompletePrompt: CompletableSession | null
  /** E2: selected draft session IDs to confirm. */
  selectedSessionIds: number[]
  /** E2: explicit committed sessions replaced by selected draft sessions. */
  replacements: ConfirmReplacement[]
  /** E2: server confirm-preview result for the current selection & replacements. */
  confirmPreview: ConfirmPreviewResponse | null
  confirmPreviewLoading: boolean
  confirmPreviewError: string | null
  /** E1: advisory warnings returned by the latest successful manual placement/move. */
  manualWarnings: SessionWarning[]
  manualNotice: string | null
  isBusy: boolean
}

export const INITIAL_SCHEDULE_STATE: ScheduleState = {
  calendar: { status: 'loading' },
  proposal: null,
  proposalError: null,
  proposalRestoring: false,
  staleRecovery: null,
  conflicts: [],
  sessionConflicts: [],
  pageError: null,
  generateError: null,
  generateNeedsRules: false,
  sessionError: null,
  earlyCompletePrompt: null,
  selectedSessionIds: [],
  replacements: [],
  confirmPreview: null,
  confirmPreviewLoading: false,
  confirmPreviewError: null,
  manualWarnings: [],
  manualNotice: null,
  isBusy: false,
}

function describeError(err: unknown, fallback: string): string {
  return err instanceof ApiError ? `${err.code}: ${err.message}` : fallback
}

/**
 * QA BUG-02: after these answers to Edit, Delete or Discard the proposal on screen may be outdated (another version,
 * no longer PROPOSED, or gone), so it is read again by its ID. Nothing is ever sent again automatically.
 */
function proposalMayBeOutdated(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.status === 404 ||
      (err.status === 409 && (err.code === 'STALE_VERSION' || err.code === 'DATA_CONFLICT')))
  )
}

function describeEditError(err: unknown): string {
  if (err instanceof ApiError && err.code === 'CONSTRAINT_VIOLATION' && err.conflicts.length > 0) {
    return i18n.t('scheduleApi.khongLuuDuocThoiGian')
  }
  return describeSessionWriteError(err, i18n.t('scheduleApi.khongCapNhatDuocPhien'))
}

function describeSessionWriteError(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 404) {
    return i18n.t('scheduleApi.phienNayKhongConTrong')
  }
  if (proposalMayBeOutdated(err)) {
    return i18n.t('scheduleApi.deXuatVuaThayDoi')
  }
  return describeError(err, fallback)
}

function describeCompleteSessionError(err: unknown): string {
  if (!(err instanceof ApiError)) return i18n.t('scheduleApi.khongHoanThanhDuocPhien')
  if (err.code === 'STALE_VERSION') {
    return i18n.t('scheduleApi.phienNayVuaDuocCap')
  }
  if (err.code === 'DATA_CONFLICT') {
    return i18n.t('scheduleApi.phienNayKhongDuDieu')
  }
  if (err.status === 403) return i18n.t('scheduleApi.banKhongCoQuyenHoan')
  if (err.status === 404) return i18n.t('scheduleApi.khongTimThayPhienLich')
  return describeError(err, i18n.t('scheduleApi.khongHoanThanhDuocPhien'))
}

/**
 * Drives the schedule page without React, so its action paths can be checked on their own.
 * - Calendar and the saved proposal load independently and each is published as soon as it settles.
 * - A newer load, a proposal action or an account change makes older responses stale; stale responses
 *   never touch state or the saved proposal ID.
 * - Every action is bound to the account that started it: after a token change its late success, error
 *   and finally are all ignored.
 * - The controller remembers the token it last saw. Before any load or action it compares that with
 *   localStorage, so a token replaced or removed in another tab switches accounts first and an action is
 *   never sent with the new account's credential while the page still shows the old account.
 */
export function createScheduleController(
  publish: (state: ScheduleState) => void,
  options: { onAccountChange?: () => void } = {},
) {
  let state = INITIAL_SCHEDULE_STATE
  let account = 0
  let knownToken = getAuthToken()
  let calendarTicket = 0
  let proposalTicket = 0
  let previewTicket = 0
  // Stale-Confirm recovery has its own ticket: Refresh or a range change (load) must neither cancel it nor be
  // cancelled by it. Only a newer recovery, a server answer to another proposal action or an account change does.
  let recoveryTicket = 0
  // The range and the zone it was computed for. Null means "no valid range": Calendar is never requested then.
  let range: { startIso: string; endIso: string; zone: string } | null = null
  // ACTIVE conflicts of the last successful Calendar load and the range/zone they belong to (QA BUG-08).
  let lastActive: { key: string; conflicts: CalendarConflict[] } | null = null
  const rangeKey = (r: { startIso: string; endIso: string; zone: string }): string =>
    `${r.startIso}|${r.endIso}|${r.zone}`

  function set(patch: Partial<ScheduleState>): void {
    state = { ...state, ...patch }
    publish(state)
  }

  /** Another account: drop the previous account's state, saved proposal ID and everything in flight. */
  function switchAccount(token: string): void {
    knownToken = token
    account++
    calendarTicket++
    proposalTicket++
    previewTicket++
    recoveryTicket++
    // The new account's zone is not known yet: the page sets a new range once its profile is ready.
    range = null
    lastActive = null
    activeProposalStore.write(null)
    state = INITIAL_SCHEDULE_STATE
    publish(state)
    options.onAccountChange?.()
  }

  /** True when the stored token is no longer the one this page represents (it then switches accounts). */
  function accountChangedInStorage(): boolean {
    const current = getAuthToken()
    if (current === knownToken) return false
    switchAccount(current)
    return true
  }

  /**
   * True while `owner` is still this page's account and its token is still the stored one. If another tab
   * replaced the token before its storage event was handled, this switches accounts now and loads the new
   * one (the late event then finds nothing to change), and the caller drops the response.
   */
  function isCurrent(owner: number): boolean {
    if (owner !== account) return false
    if (!accountChangedInStorage()) return true
    void load()
    return false
  }

  function reconcileSelection(
    batch: ProposalBatchResponse | null,
    keepExisting: boolean,
  ): { selectedSessionIds: number[]; replacements: ConfirmReplacement[] } {
    if (!batch || batch.status !== 'PROPOSED') {
      return { selectedSessionIds: [], replacements: [] }
    }
    const validIds = new Set(batch.sessions.map((s) => s.sessionId))
    const selectedSessionIds = keepExisting
      ? batch.sessions.map((s) => s.sessionId).filter((id) => state.selectedSessionIds.includes(id))
      : batch.sessions.map((s) => s.sessionId)
    const selectedSet = new Set(selectedSessionIds)
    const replacements = keepExisting
      ? state.replacements.filter(
          (r) => validIds.has(r.proposedSessionId) && selectedSet.has(r.proposedSessionId),
        )
      : []
    return { selectedSessionIds, replacements }
  }

  /** The server's answer to a proposal action; it wins over any proposal load still in flight. */
  function rememberProposal(batch: ProposalBatchResponse | null): void {
    proposalTicket++
    previewTicket++
    recoveryTicket++
    const active = batch?.status === 'PROPOSED' ? batch : null
    const sameProposal =
      active !== null && state.proposal !== null && state.proposal.proposalId === active.proposalId
    const { selectedSessionIds, replacements } = reconcileSelection(active, sameProposal)
    activeProposalStore.write(active?.proposalId ?? null)
    set({
      proposal: active,
      proposalError: null,
      proposalRestoring: false,
      staleRecovery: null,
      selectedSessionIds,
      replacements,
      confirmPreview: null,
      confirmPreviewLoading: false,
      confirmPreviewError: null,
    })
  }

  /** True while Confirm must not be sent for the proposal on screen (its version was rejected as stale). */
  function recoveryLocksConfirm(): boolean {
    const phase = state.staleRecovery?.phase
    return phase === 'loading' || phase === 'failed'
  }

  /**
   * Re-reads the proposal Confirm was just rejected for, by its own ID (no Calendar, no range). Confirm stays
   * locked until the answer is the same proposal, PROPOSED, with a version above the rejected one. Nothing is
   * ever confirmed from here: the user has to click Confirm again.
   */
  function recoverStale(proposalId: number, rejectedVersion: number): void {
    const owner = account
    const run = ++recoveryTicket
    // From here the recovery owns the proposal: a proposal GET already sent by load()/Refresh is dropped.
    proposalTicket++
    set({
      proposalRestoring: false,
      staleRecovery: { phase: 'loading', proposalId, rejectedVersion },
    })

    const gone = (): void => {
      proposalTicket++
      activeProposalStore.write(null)
      set({
        proposal: null,
        proposalError: null,
        proposalRestoring: false,
        staleRecovery: null,
        pageError: i18n.t('scheduleApi.deXuatNayKhongCon'),
      })
    }
    const failed = (message: string): void => {
      set({ staleRecovery: { phase: 'failed', proposalId, rejectedVersion, message } })
    }

    scheduleApi.getProposal(proposalId).then(
      (batch) => {
        if (run !== recoveryTicket || !isCurrent(owner)) return
        if (batch?.status !== undefined && batch.status !== 'PROPOSED') return gone()
        if (
          batch?.status !== 'PROPOSED' ||
          batch.proposalId !== proposalId ||
          typeof batch.version !== 'number' ||
          batch.version <= rejectedVersion
        ) {
          return failed(i18n.t('scheduleApi.chuaTaiDuocPhienBan'))
        }
        proposalTicket++
        previewTicket++
        activeProposalStore.write(proposalId)
        const { selectedSessionIds, replacements } = reconcileSelection(
          batch,
          state.proposal?.proposalId === proposalId,
        )
        set({
          proposal: batch,
          proposalError: null,
          proposalRestoring: false,
          pageError: null,
          conflicts: [],
          selectedSessionIds,
          replacements,
          confirmPreview: null,
          confirmPreviewError: null,
          staleRecovery: { phase: 'review', proposalId, rejectedVersion },
        })
      },
      (err: unknown) => {
        if (run !== recoveryTicket || !isCurrent(owner)) return
        if (err instanceof ApiError && err.status === 404) return gone()
        failed(describeError(err, i18n.t('scheduleApi.khongKetNoiDuocMay')))
      },
    )
  }

  /**
   * QA BUG-02: reads the proposal again by its own ID after Edit, Delete or Discard was refused because it may be
   * outdated. A PROPOSED answer replaces the one on screen (new version); anything else (another status, 404) means
   * the proposal is gone: it is dropped and the Calendar is reloaded. Other failures keep it with a retry note.
   */
  function reloadProposal(proposalId: number): void {
    const owner = account
    const run = ++proposalTicket
    const gone = (): void => {
      activeProposalStore.write(null)
      // load() clears pageError when it starts, so the message is set after it has started.
      void load()
      set({
        proposal: null,
        proposalError: null,
        proposalRestoring: false,
        pageError: i18n.t('scheduleApi.proposalGone'),
      })
    }
    scheduleApi.getProposal(proposalId).then(
      (batch) => {
        if (run !== proposalTicket || !isCurrent(owner)) return
        if (batch?.status === 'PROPOSED' && batch.proposalId === proposalId) {
          activeProposalStore.write(proposalId)
          const { selectedSessionIds, replacements } = reconcileSelection(
            batch,
            state.proposal?.proposalId === proposalId,
          )
          set({
            proposal: batch,
            proposalError: null,
            proposalRestoring: false,
            selectedSessionIds,
            replacements,
            confirmPreview: null,
          })
        } else {
          gone()
        }
      },
      (err: unknown) => {
        if (run !== proposalTicket || !isCurrent(owner)) return
        if (err instanceof ApiError && err.status === 404) return gone()
        set({
          proposalError: i18n.t('scheduleApi.proposalReloadFailed', {
            reason: describeError(err, i18n.t('scheduleApi.serverUnreachable')),
          }),
        })
      },
    )
  }

  function load(): Promise<void> {
    if (range === null) return Promise.resolve()
    // Another account: its range is dropped (its zone is unknown) and nothing is requested until the page sets one.
    if (accountChangedInStorage() || range === null) return Promise.resolve()
    const owner = account
    const { startIso, endIso, zone } = range
    const key = rangeKey(range)
    const calendarRun = ++calendarTicket
    const proposalRun = ++proposalTicket
    // While a stale Confirm is recovering, that recovery owns the proposal: this load leaves it alone.
    const savedId = recoveryLocksConfirm() ? null : activeProposalStore.read()
    set({ calendar: { status: 'loading' }, pageError: null, proposalRestoring: savedId !== null })

    const calendar = scheduleApi.getCalendar(startIso, endIso).then(
      (data) => {
        if (calendarRun !== calendarTicket || !isCurrent(owner)) return
        const verdict = checkServerZone(zone, data.timezone)
        if (verdict === 'ok') {
          lastActive = { key, conflicts: data.conflicts }
          set({
            calendar: {
              status: 'ready',
              sessions: data.sessions,
              fixedEvents: data.fixedEvents,
              groupEvents: data.groupEvents,
              conflicts: data.conflicts,
            },
            // QA BUG-08: the inputs a rejected Confirm was judged on may have changed; the fresh Calendar decides.
            conflicts: [],
          })
        } else if (verdict === 'mismatch' && data.timezone !== null) {
          set({ calendar: { status: 'zone-mismatch', requested: zone, server: data.timezone } })
        } else {
          set({ calendar: { status: 'zone-unverifiable', requested: zone } })
        }
      },
      (err: unknown) => {
        if (calendarRun !== calendarTicket || !isCurrent(owner)) return
        set({
          calendar: {
            status: 'error',
            message: i18n.t('scheduleApi.calendarUnavailable', {
              reason: describeError(err, i18n.t('scheduleApi.serverUnreachable')),
            }),
            staleConflicts: lastActive?.key === key ? lastActive.conflicts : [],
          },
        })
      },
    )

    // No saved ID: keep whatever proposal is already on screen.
    const proposal =
      savedId === null
        ? Promise.resolve()
        : scheduleApi.getProposal(savedId).then(
            (batch) => {
              if (proposalRun !== proposalTicket || !isCurrent(owner)) return
              if (batch?.status === 'PROPOSED') {
                const { selectedSessionIds, replacements } = reconcileSelection(
                  batch,
                  state.proposal?.proposalId === batch.proposalId,
                )
                set({
                  proposal: batch,
                  proposalError: null,
                  proposalRestoring: false,
                  selectedSessionIds,
                  replacements,
                })
              } else {
                activeProposalStore.write(null)
                set({ proposal: null, proposalError: null, proposalRestoring: false })
              }
            },
            (err: unknown) => {
              if (proposalRun !== proposalTicket || !isCurrent(owner)) return
              if (err instanceof ApiError && err.status === 404) {
                // Replaced, deleted or not owned by the current account.
                activeProposalStore.write(null)
                set({ proposal: null, proposalError: null, proposalRestoring: false })
              } else {
                // Keep the saved ID so a later reload can retry.
                set({
                  proposalRestoring: false,
                  proposalError: i18n.t('scheduleApi.proposalRestoreFailed', {
                    reason: describeError(err, i18n.t('scheduleApi.serverUnreachable')),
                  }),
                })
              }
            },
          )

    return Promise.all([calendar, proposal]).then(() => undefined)
  }

  /** Runs one action for the account that started it. Resolves true only if it succeeded for that account. */
  async function act<T>(
    clear: Partial<ScheduleState>,
    request: () => Promise<T>,
    onSuccess: (value: T) => void,
    onError: (err: unknown) => Partial<ScheduleState>,
  ): Promise<boolean> {
    if (accountChangedInStorage()) {
      // The page still showed the previous account: never send its action with the new credential.
      void load()
      return false
    }
    const owner = account
    set({ ...clear, conflicts: [], isBusy: true })
    try {
      // request() reads the token synchronously, in the same tick as the check above.
      const value = await request()
      if (!isCurrent(owner)) return false
      onSuccess(value)
      return true
    } catch (err) {
      if (isCurrent(owner)) set(onError(err))
      return false
    } finally {
      // After an account switch (here or in isCurrent) the new account's busy state is left alone.
      if (owner === account) set({ isBusy: false })
    }
  }

  function runCompleteSession(
    sessionId: number,
    sessionVersion: number,
    clearPrompt: boolean,
  ): Promise<boolean> {
    if (!Number.isSafeInteger(sessionVersion) || sessionVersion < 0 || state.isBusy) {
      return Promise.resolve(false)
    }
    return act(
      clearPrompt ? { sessionError: null, earlyCompletePrompt: null } : { sessionError: null },
      () => scheduleApi.completeSession(sessionId, { version: sessionVersion }),
      (returned) => {
        if (state.calendar.status === 'ready') {
          const nextStatus: CommittedSession['status'] =
            returned.status === 'COMPLETED' ? 'COMPLETED' : 'CONFIRMED'
          const nextVersion =
            typeof returned.version === 'number' &&
            Number.isSafeInteger(returned.version) &&
            returned.version >= 0
              ? returned.version
              : undefined
          set({
            calendar: {
              ...state.calendar,
              sessions: state.calendar.sessions.map((item) =>
                item.sessionId === sessionId
                  ? {
                      ...item,
                      startAt: returned.startAt ?? item.startAt,
                      endAt: returned.endAt ?? item.endAt,
                      status: nextStatus,
                      ...(nextVersion === undefined ? {} : { version: nextVersion }),
                    }
                  : item,
              ),
            },
          })
        }
        void load()
      },
      (err) => {
        if (
          err instanceof ApiError &&
          (err.status === 409 || err.status === 404 || err.status === 403)
        ) {
          void load()
        }
        return { sessionError: describeCompleteSessionError(err) }
      },
    )
  }

  return {
    getState: (): ScheduleState => state,

    /** Sets the range and the zone it was computed for, then loads it (one Calendar request). */
    setRange(startIso: string, endIso: string, zone: string): Promise<void> {
      range = { startIso, endIso, zone }
      return load()
    },

    /**
     * No valid range any more (profile not ready, profile failed, Retry started): drops the stored range and zone
     * and makes every Calendar request still in flight stale. Refresh and account synchronisation then send no
     * Calendar request until `setRange` is called again.
     */
    clearRange(): void {
      range = null
      calendarTicket++
      set({ calendar: { status: 'loading' } })
    },

    refresh: (): Promise<void> => load(),

    /**
     * Call on every `storage` event (including `clear()`, whose key is null). localStorage already holds the
     * new value, so it is compared with the remembered token; on a change the new account is loaded.
     */
    syncWithStorage(): { changed: boolean; done: Promise<void> } {
      const changed = accountChangedInStorage()
      return { changed, done: changed ? load() : Promise.resolve() }
    },

    dismiss(field: 'generateError' | 'sessionError' | 'manualNotice'): void {
      if (field === 'sessionError') {
        set({ sessionError: null, sessionConflicts: [] })
      } else if (field === 'manualNotice') {
        set({ manualNotice: null, manualWarnings: [] })
      } else {
        set({ generateError: null, generateNeedsRules: false })
      }
    },

    async placeManualSession(request: ManualSessionRequest): Promise<ManualActionResult> {
      if (accountChangedInStorage()) {
        void load()
        return {
          ok: false,
          error: i18n.t('scheduleApi.taiKhoanDaThayDoi'),
          fieldErrors: {},
          staleVersion: false,
        }
      }
      const owner = account
      set({ pageError: null, isBusy: true })
      try {
        const data = await scheduleApi.placeManualSession(request)
        if (!isCurrent(owner)) {
          return {
            ok: false,
            error: i18n.t('scheduleApi.taiKhoanDaThayDoi'),
            fieldErrors: {},
            staleVersion: false,
          }
        }
        set({
          manualWarnings: data.warnings ?? [],
          manualNotice: i18n.t('scheduleApi.daXepPhienThuCong', {
            sessionTaskTitle: data.session.taskTitle,
          }),
        })
        void load()
        return { ok: true, data }
      } catch (err) {
        if (!isCurrent(owner)) {
          return {
            ok: false,
            error: i18n.t('scheduleApi.taiKhoanDaThayDoi'),
            fieldErrors: {},
            staleVersion: false,
          }
        }
        const staleVersion = err instanceof ApiError && err.code === 'STALE_VERSION'
        if (err instanceof ApiError && (staleVersion || err.status === 404 || err.status === 409)) {
          void load()
        }
        return {
          ok: false,
          error: describeError(err, i18n.t('scheduleApi.khongDatLichThuCong')),
          fieldErrors: err instanceof ApiError ? err.fieldErrors : {},
          staleVersion,
        }
      } finally {
        if (owner === account) set({ isBusy: false })
      }
    },

    async createManualTaskWithSession(
      request: ManualTaskSessionRequest,
    ): Promise<ManualActionResult> {
      if (accountChangedInStorage()) {
        void load()
        return {
          ok: false,
          error: i18n.t('scheduleApi.taiKhoanDaThayDoi'),
          fieldErrors: {},
          staleVersion: false,
        }
      }
      const owner = account
      set({ pageError: null, isBusy: true })
      try {
        const data = await scheduleApi.createManualTaskWithSession(request)
        if (!isCurrent(owner)) {
          return {
            ok: false,
            error: i18n.t('scheduleApi.taiKhoanDaThayDoi'),
            fieldErrors: {},
            staleVersion: false,
          }
        }
        set({
          manualWarnings: data.warnings ?? [],
          manualNotice: i18n.t('scheduleApi.daTaoCongViecSessiontasktitle', {
            sessionTaskTitle: data.session.taskTitle,
          }),
        })
        void load()
        return { ok: true, data }
      } catch (err) {
        if (!isCurrent(owner)) {
          return {
            ok: false,
            error: i18n.t('scheduleApi.taiKhoanDaThayDoi'),
            fieldErrors: {},
            staleVersion: false,
          }
        }
        return {
          ok: false,
          error: describeError(err, i18n.t('scheduleApi.khongTaoDuocCongViec')),
          fieldErrors: err instanceof ApiError ? err.fieldErrors : {},
          staleVersion: false,
        }
      } finally {
        if (owner === account) set({ isBusy: false })
      }
    },

    async moveConfirmedSession(
      sessionId: number,
      request: SessionMoveRequest,
    ): Promise<ManualActionResult> {
      if (accountChangedInStorage()) {
        void load()
        return {
          ok: false,
          error: i18n.t('scheduleApi.taiKhoanDaThayDoi'),
          fieldErrors: {},
          staleVersion: false,
        }
      }
      const owner = account
      set({ sessionError: null, isBusy: true })
      try {
        const data = await scheduleApi.moveConfirmedSession(sessionId, request)
        if (!isCurrent(owner)) {
          return {
            ok: false,
            error: i18n.t('scheduleApi.taiKhoanDaThayDoi'),
            fieldErrors: {},
            staleVersion: false,
          }
        }
        set({
          manualWarnings: data.warnings ?? [],
          manualNotice: i18n.t('scheduleApi.daCapNhatGioCho', {
            sessionTaskTitle: data.session.taskTitle,
          }),
        })
        void load()
        return { ok: true, data }
      } catch (err) {
        if (!isCurrent(owner)) {
          return {
            ok: false,
            error: i18n.t('scheduleApi.taiKhoanDaThayDoi'),
            fieldErrors: {},
            staleVersion: false,
          }
        }
        const staleVersion = err instanceof ApiError && err.code === 'STALE_VERSION'
        if (
          err instanceof ApiError &&
          (staleVersion || err.status === 404 || err.status === 403 || err.status === 409)
        ) {
          void load()
        }
        return {
          ok: false,
          error: staleVersion
            ? i18n.t('scheduleApi.phienNayVuaThayDoi')
            : describeError(err, i18n.t('scheduleApi.khongDoiDuocGioPhien')),
          fieldErrors: err instanceof ApiError ? err.fieldErrors : {},
          staleVersion,
        }
      } finally {
        if (owner === account) set({ isBusy: false })
      }
    },

    generate: (request: GenerateScheduleRequest): Promise<boolean> =>
      act(
        { generateError: null, generateNeedsRules: false },
        () => scheduleApi.generateProposal(request),
        rememberProposal,
        (err) => {
          const needsRules = err instanceof ApiError && err.code === 'NO_AVAILABILITY_RULE'
          return {
            generateError: needsRules
              ? i18n.t('scheduleApi.chuaCoQuyTacThoi')
              : describeError(err, i18n.t('scheduleApi.khongTaoDuocDeXuat')),
            generateNeedsRules: needsRules,
          }
        },
      ),

    editSession: (
      sessionId: number,
      startAtIso: string,
      endAtIso: string,
      batchVersion: number,
    ): Promise<boolean> => {
      const proposalId = state.proposal?.proposalId
      return act(
        { sessionError: null, sessionConflicts: [] },
        () =>
          scheduleApi.editSession(sessionId, {
            startAt: startAtIso,
            endAt: endAtIso,
            version: batchVersion,
          }),
        rememberProposal,
        (err) => {
          if (proposalId !== undefined && proposalMayBeOutdated(err)) reloadProposal(proposalId)
          return {
            sessionError: describeEditError(err),
            sessionConflicts: err instanceof ApiError ? err.conflicts : [],
          }
        },
      )
    },

    deleteSession: (sessionId: number, batchVersion: number): Promise<boolean> => {
      const proposalId = state.proposal?.proposalId
      return act(
        { sessionError: null, sessionConflicts: [] },
        () => scheduleApi.deleteSession(sessionId, batchVersion),
        rememberProposal,
        (err) => {
          if (proposalId !== undefined && proposalMayBeOutdated(err)) reloadProposal(proposalId)
          return {
            sessionError: describeSessionWriteError(err, i18n.t('scheduleApi.khongXoaDuocPhien')),
          }
        },
      )
    },

    completeSession: (sessionId: number, sessionVersion: number): Promise<boolean> =>
      runCompleteSession(sessionId, sessionVersion, false),

    /**
     * Initiates session completion from the UI: if `nowMs` is before `target.endAt`, opens the
     * early-completion confirmation prompt without sending any request; otherwise completes immediately.
     */
    requestCompleteSession: (
      target: CompletableSession,
      nowMs: number = Date.now(),
    ): Promise<boolean> => {
      if (!Number.isSafeInteger(target.version) || target.version < 0 || state.isBusy) {
        return Promise.resolve(false)
      }
      if (accountChangedInStorage()) {
        void load()
        return Promise.resolve(false)
      }
      if (isBeforePlannedEnd(target.endAt, nowMs)) {
        set({ earlyCompletePrompt: target, sessionError: null })
        return Promise.resolve(false)
      }
      return runCompleteSession(target.sessionId, target.version, true)
    },

    cancelEarlyComplete(): void {
      if (accountChangedInStorage()) {
        void load()
        return
      }
      if (state.earlyCompletePrompt !== null) set({ earlyCompletePrompt: null })
    },

    confirmEarlyComplete: (): Promise<boolean> => {
      if (accountChangedInStorage()) {
        void load()
        return Promise.resolve(false)
      }
      const target = state.earlyCompletePrompt
      if (target === null || state.isBusy) return Promise.resolve(false)
      return runCompleteSession(target.sessionId, target.version, true)
    },

    /** Reloads the proposal again after a failed stale-Confirm recovery. Never sends a Confirm. */
    retryStaleRecovery(): void {
      if (accountChangedInStorage()) {
        void load()
        return
      }
      const recovery = state.staleRecovery
      if (recovery?.phase !== 'failed') return
      recoverStale(recovery.proposalId, recovery.rejectedVersion)
    },

    toggleDraftSessionSelection(sessionId: number): void {
      if (accountChangedInStorage()) {
        void load()
        return
      }
      const proposal = state.proposal
      if (!proposal || !proposal.sessions.some((s) => s.sessionId === sessionId)) return
      const exists = state.selectedSessionIds.includes(sessionId)
      const nextSelected = exists
        ? state.selectedSessionIds.filter((id) => id !== sessionId)
        : [...state.selectedSessionIds, sessionId]
      const nextReplacements = exists
        ? state.replacements.filter((r) => r.proposedSessionId !== sessionId)
        : state.replacements
      previewTicket++
      set({
        selectedSessionIds: nextSelected,
        replacements: nextReplacements,
        confirmPreview: null,
        confirmPreviewError: null,
        pageError: null,
      })
    },

    setSelectedSessionIds(sessionIds: number[]): void {
      if (accountChangedInStorage()) {
        void load()
        return
      }
      const proposal = state.proposal
      if (!proposal) return
      const validIds = new Set(proposal.sessions.map((s) => s.sessionId))
      const nextSelected = sessionIds.filter((id) => validIds.has(id))
      const nextSet = new Set(nextSelected)
      const nextReplacements = state.replacements.filter((r) => nextSet.has(r.proposedSessionId))
      previewTicket++
      set({
        selectedSessionIds: nextSelected,
        replacements: nextReplacements,
        confirmPreview: null,
        confirmPreviewError: null,
        pageError: null,
      })
    },

    setReplacement(
      proposedSessionId: number,
      target: { sessionId: number; version: number } | null,
    ): void {
      if (accountChangedInStorage()) {
        void load()
        return
      }
      const without = state.replacements.filter((r) => r.proposedSessionId !== proposedSessionId)
      const nextReplacements =
        target === null
          ? without
          : [
              ...without,
              {
                proposedSessionId,
                replacesSessionId: target.sessionId,
                replacesSessionVersion: target.version,
              },
            ]
      const nextSelected =
        target !== null && !state.selectedSessionIds.includes(proposedSessionId)
          ? [...state.selectedSessionIds, proposedSessionId]
          : state.selectedSessionIds
      previewTicket++
      set({
        selectedSessionIds: nextSelected,
        replacements: nextReplacements,
        confirmPreview: null,
        confirmPreviewError: null,
      })
    },

    async refreshConfirmPreview(): Promise<ConfirmPreviewResponse | null> {
      if (accountChangedInStorage()) {
        void load()
        return null
      }
      const proposal = state.proposal
      if (proposal === null) return null
      if (state.selectedSessionIds.length === 0) {
        previewTicket++
        set({
          confirmPreview: null,
          confirmPreviewLoading: false,
          confirmPreviewError: i18n.t('scheduleApi.hayChonItNhatMot'),
        })
        return null
      }
      const owner = account
      const run = ++previewTicket
      const payload: ConfirmRequest = {
        version: proposal.version,
        sessionIds: [...state.selectedSessionIds],
        ...(state.replacements.length > 0 ? { replacements: [...state.replacements] } : {}),
      }
      set({ confirmPreviewLoading: true, confirmPreviewError: null })
      try {
        const preview = await scheduleApi.previewConfirm(proposal.proposalId, payload)
        if (run !== previewTicket || !isCurrent(owner)) return null
        set({ confirmPreview: preview, confirmPreviewLoading: false, confirmPreviewError: null })
        return preview
      } catch (err) {
        if (run !== previewTicket || !isCurrent(owner)) return null
        if (proposalMayBeOutdated(err)) {
          reloadProposal(proposal.proposalId)
        }
        set({
          confirmPreview: null,
          confirmPreviewLoading: false,
          confirmPreviewError: describeError(err, i18n.t('scheduleApi.khongTaiDuocBanXem')),
        })
        return null
      }
    },

    confirm(options?: {
      sessionIds?: number[]
      replacements?: ConfirmReplacement[]
    }): Promise<boolean> {
      const proposal = state.proposal
      // No second Confirm while one is in flight, and none for a stale proposal that is still being recovered.
      if (proposal === null || state.isBusy || recoveryLocksConfirm()) return Promise.resolve(false)
      const sessionIds = options?.sessionIds ?? state.selectedSessionIds
      if (sessionIds.length === 0) {
        set({ pageError: i18n.t('scheduleApi.hayChonItNhatMot2') })
        return Promise.resolve(false)
      }
      const replacements = options?.replacements ?? state.replacements
      const payload: ConfirmRequest = {
        version: proposal.version,
        sessionIds: [...sessionIds],
        ...(replacements.length > 0 ? { replacements: [...replacements] } : {}),
      }
      return act(
        { pageError: null, staleRecovery: null },
        () => scheduleApi.confirmProposal(proposal.proposalId, payload),
        () => {
          rememberProposal(null)
          void load()
        },
        (err) => {
          if (err instanceof ApiError && err.code === 'STALE_VERSION') {
            // Never replay the POST: read the current proposal and let the user decide.
            recoverStale(proposal.proposalId, proposal.version)
            return {}
          }
          return err instanceof ApiError && err.conflicts.length > 0
            ? { conflicts: err.conflicts }
            : { pageError: describeError(err, i18n.t('scheduleApi.khongXacNhanDuocLich')) }
        },
      )
    },

    discard(): Promise<boolean> {
      const proposal = state.proposal
      if (proposal === null) return Promise.resolve(false)
      return act(
        { pageError: null },
        () => scheduleApi.discardProposal(proposal.proposalId, proposal.version),
        () => rememberProposal(null),
        (err) => {
          if (proposalMayBeOutdated(err)) {
            reloadProposal(proposal.proposalId)
            return {
              pageError: describeSessionWriteError(err, i18n.t('scheduleApi.khongHuyDuocDeXuat')),
            }
          }
          return { pageError: describeError(err, i18n.t('scheduleApi.khongHuyDuocDeXuat')) }
        },
      )
    },
  }
}

export interface ScheduleView {
  sessions: ScheduleGridSession[]
  fixedEvents: CalendarFixedEvent[]
  groupEvents: CalendarGroupEvent[]
  calendarConflicts: CalendarConflict[]
  /** The conflicts come from an earlier load because the last Calendar request failed (QA BUG-08). */
  calendarConflictsOutdated: boolean
  /** Full-area spinner: calendar still loading and nothing else to show yet. */
  showSpinner: boolean
  /** Small note next to a grid that is still waiting for the calendar or a saved proposal. */
  pendingNote: string | null
  /**
   * "No sessions" message: only after the calendar loaded successfully, nothing is scheduled, no saved
   * proposal is still being restored and restoring it did not fail (its ID is kept for a retry).
   */
  showEmptyState: boolean
}

export function deriveScheduleView(state: ScheduleState): ScheduleView {
  const ready = state.calendar.status === 'ready' ? state.calendar : null
  const committed = ready ? ready.sessions : []
  const fixedEvents = ready ? ready.fixedEvents : []
  const groupEvents = ready ? (ready.groupEvents ?? []) : []
  const failed = state.calendar.status === 'error' ? state.calendar : null
  const calendarConflicts = ready ? ready.conflicts : (failed?.staleConflicts ?? [])
  const sessions: ScheduleGridSession[] = [...committed, ...(state.proposal?.sessions ?? [])]
  const loading = state.calendar.status === 'loading'
  const showSpinner = loading && sessions.length === 0
  let pendingNote: string | null = null
  if (!showSpinner && loading) pendingNote = i18n.t('scheduleApi.dangTaiPhienDaXac')
  else if (!showSpinner && state.proposalRestoring)
    pendingNote = i18n.t('scheduleApi.dangKhoiPhucDeXuat')
  return {
    sessions,
    fixedEvents,
    groupEvents,
    calendarConflicts,
    calendarConflictsOutdated: failed !== null && failed.staleConflicts.length > 0,
    showSpinner,
    pendingNote,
    showEmptyState:
      state.calendar.status === 'ready' &&
      sessions.length === 0 &&
      fixedEvents.length === 0 &&
      groupEvents.length === 0 &&
      !state.proposalRestoring &&
      state.proposalError === null,
  }
}
