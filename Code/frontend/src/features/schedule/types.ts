export type ProposalStatus = 'PROPOSED' | 'CONFIRMED' | 'CANCELLED'
export type SessionStatus = 'PROPOSED' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED'
export type UnscheduledReason = 'DEADLINE_PASSED' | 'INSUFFICIENT_TIME'

export interface ProposedSession {
  sessionId: number
  taskId: number
  taskTitle: string
  startAt: string
  endAt: string
  status: SessionStatus
  version: number
}

export type CommittedSessionStatus = 'CONFIRMED' | 'COMPLETED'

/**
 * A committed session from GET /v1/calendar (`CalendarSession`), carrying its optimistic-lock `version`.
 * A version alone does not prove eligibility for completion (legacy or conflicted sessions may be rejected).
 */
export interface CommittedSession {
  sessionId: number
  taskId: number
  taskTitle: string
  startAt: string
  endAt: string
  status: CommittedSessionStatus
  version?: number
}

/** What the calendar grid renders: editable proposal sessions and read-only committed sessions. */
export type ScheduleGridSession = ProposedSession | CommittedSession

/** One occurrence of a fixed event from GET /v1/calendar (backend-expanded; WEEKLY repeats the same ID). */
export interface CalendarFixedEvent {
  fixedEventId: number
  title: string
  recurrenceType: 'ONCE' | 'WEEKLY'
  startAt: string
  endAt: string
}

/** `data` of GET /v1/calendar. Every field is checked on read: the generated response types have no `required`. */
export interface CalendarResponse {
  start?: string
  end?: string
  timezone?: string
  sessions?: Array<Omit<CommittedSession, 'status'> & { status: string }>
  fixedEvents?: unknown[]
}

/** What the schedule page keeps from GET /v1/calendar for one range. */
export interface CalendarData {
  sessions: CommittedSession[]
  fixedEvents: CalendarFixedEvent[]
  /** The zone the server expanded the fixed events in; null when it sent none. */
  timezone: string | null
}

export interface UnscheduledTask {
  taskId: number
  taskTitle: string
  reason: UnscheduledReason
  missingMinutes: number
}

export interface ProposalBatchResponse {
  proposalId: number
  version: number
  status: ProposalStatus
  horizonStart: string
  horizonEnd: string
  sessions: ProposedSession[]
  unscheduledTasks: UnscheduledTask[]
  createdAt: string
  confirmedAt: string | null
}

export interface GenerateScheduleRequest {
  windowStart: string
  windowEnd: string
  includeTaskIds?: number[]
}

export interface SessionEditRequest {
  startAt: string
  endAt: string
  version: number
}

export interface ConfirmRequest {
  version: number
}

export interface SessionCompleteRequest {
  version: number
}
