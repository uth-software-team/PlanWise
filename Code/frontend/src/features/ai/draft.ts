import { getToken } from '@/lib/auth-token'
import { fromZonedLocalInput, toZonedLocalInput } from '@/lib/zoned-time'

import type { TaskCategory, TaskCreateRequest, TaskDraft, TaskPriority } from './api/aiApi'

/** Same limit as the backend (`TaskParseRequest.MAX_TEXT_CODE_POINTS`): Unicode code points, an emoji counts as one. */
export const MAX_PARSE_CODE_POINTS = 1000
const MAX_TITLE_LENGTH = 255
const MAX_INT32 = 2_147_483_647

export const PRIORITY_OPTIONS: ReadonlyArray<{ value: TaskPriority; label: string }> = [
  { value: 'LOW', label: 'Thấp' },
  { value: 'MEDIUM', label: 'Trung bình' },
  { value: 'HIGH', label: 'Cao' },
  { value: 'URGENT', label: 'Khẩn cấp' },
]

export const CATEGORY_OPTIONS: ReadonlyArray<{ value: TaskCategory; label: string }> = [
  { value: 'STUDY', label: 'Học tập' },
  { value: 'WORK', label: 'Công việc' },
  { value: 'PERSONAL', label: 'Cá nhân' },
  { value: 'PROJECT', label: 'Dự án' },
  { value: 'OTHER', label: 'Khác' },
]

export function codePointLength(text: string): number {
  return Array.from(text).length
}

/** Error shown before calling the AI, or null when the text can be sent. */
export function parseTextError(text: string): string | null {
  if (text.trim() === '') return 'Hãy nhập mô tả công việc.'
  if (codePointLength(text) > MAX_PARSE_CODE_POINTS) {
    return `Tối đa ${MAX_PARSE_CODE_POINTS} ký tự.`
  }
  return null
}

/** Form values as typed. Priority and category stay '' until the user picks one (no silent default). */
export interface DraftForm {
  title: string
  description: string
  durationMinutes: string
  /** `datetime-local` value in the account time zone, or '' for no deadline. */
  deadline: string
  priority: TaskPriority | ''
  category: TaskCategory | ''
  /** The AI guessed the duration (shown as a hint; cleared when the user edits the duration). */
  durationGuessed: boolean
}

export type DraftField =
  'title' | 'description' | 'durationMinutes' | 'deadline' | 'priority' | 'category'
export type DraftErrors = Partial<Record<DraftField, string>>

export const EMPTY_FORM: DraftForm = {
  title: '',
  description: '',
  durationMinutes: '',
  deadline: '',
  priority: '',
  category: '',
  durationGuessed: false,
}

/** Fills the form from an AI draft; absent fields stay empty. The deadline is shown in the account zone. */
export function formFromDraft(draft: TaskDraft, timeZone: string): DraftForm {
  const minutes = draft.estimatedDurationMinutes
  return {
    title: draft.title ?? '',
    description: '',
    durationMinutes: minutes === undefined ? '' : String(minutes),
    deadline: draft.deadline ? toZonedLocalInput(draft.deadline, timeZone) : '',
    priority: draft.priority ?? '',
    category: draft.category ?? '',
    durationGuessed: minutes !== undefined && draft.estimatedDurationGuessed === true,
  }
}

/** Checks the form against the TaskCreateRequest rules; returns the request or the errors per field. */
export function validateForm(
  form: DraftForm,
  timeZone: string,
): { ok: true; request: TaskCreateRequest } | { ok: false; errors: DraftErrors } {
  const errors: DraftErrors = {}
  const title = form.title.trim()
  if (title === '') errors.title = 'Hãy nhập tiêu đề.'
  else if (title.length > MAX_TITLE_LENGTH) errors.title = `Tối đa ${MAX_TITLE_LENGTH} ký tự.`

  const minutesText = form.durationMinutes.trim()
  const minutes = /^\d+$/.test(minutesText) ? Number(minutesText) : NaN
  if (!(minutes >= 1 && minutes <= MAX_INT32)) {
    errors.durationMinutes = 'Nhập số phút là số nguyên dương.'
  }

  let deadline: string | undefined
  if (form.deadline !== '') {
    const iso = fromZonedLocalInput(form.deadline, timeZone)
    if (iso === null) errors.deadline = 'Thời điểm không hợp lệ theo múi giờ của bạn.'
    else deadline = iso
  }

  if (form.priority === '') errors.priority = 'Hãy chọn mức ưu tiên.'
  if (form.category === '') errors.category = 'Hãy chọn loại công việc.'

  if (Object.keys(errors).length > 0 || form.priority === '' || form.category === '') {
    return { ok: false, errors }
  }
  const description = form.description.trim()
  return {
    ok: true,
    request: {
      title,
      ...(description ? { description } : {}),
      ...(deadline ? { deadline } : {}),
      priority: form.priority,
      category: form.category,
      estimatedDurationMinutes: minutes,
    },
  }
}

/** Maps backend 400 field errors (TaskCreateRequest names) onto form fields; unknown keys are dropped. */
export function draftErrorsFrom(fieldErrors: Record<string, string>): DraftErrors {
  const map: Record<string, DraftField> = {
    title: 'title',
    description: 'description',
    estimatedDurationMinutes: 'durationMinutes',
    deadline: 'deadline',
    priority: 'priority',
    category: 'category',
  }
  const errors: DraftErrors = {}
  for (const [key, message] of Object.entries(fieldErrors)) {
    const field = map[key]
    if (field) errors[field] = message
  }
  return errors
}

/**
 * Newest-request-wins guard bound to the token: a result is applied only if no newer request started and the
 * stored token is still the one the request was sent with (another account never sees it).
 */
export function createRequestGuard() {
  let latest = 0
  return {
    begin(): { seq: number; token: string | null } {
      latest += 1
      return { seq: latest, token: getToken() }
    },
    isCurrent(ticket: { seq: number; token: string | null }): boolean {
      return ticket.seq === latest && getToken() === ticket.token
    },
    /** Drops every request in flight (e.g. the page closed). */
    cancel(): void {
      latest += 1
    },
  }
}

/** Same fallback as the backend (`DateUtils.DEFAULT_TIMEZONE`) when the account zone is missing or unknown. */
export const DEFAULT_TIME_ZONE = 'Asia/Ho_Chi_Minh'
