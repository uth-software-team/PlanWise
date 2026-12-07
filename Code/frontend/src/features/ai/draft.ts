import i18n from 'i18next'
import { getToken } from '@/lib/auth-token'
import { fromZonedLocalInput, toZonedLocalInput } from '@/lib/zoned-time'

import type { TaskCategory, TaskCreateRequest, TaskDraft, TaskPriority } from './api/aiApi'

/** Same limit as the backend (`TaskParseRequest.MAX_TEXT_CODE_POINTS`): Unicode code points, an emoji counts as one. */
export const MAX_PARSE_CODE_POINTS = 1000
const MAX_TITLE_LENGTH = 255
const MAX_INT32 = 2_147_483_647

export const PRIORITY_OPTIONS: ReadonlyArray<{ value: TaskPriority; label: string }> = [
  {
    value: 'LOW',
    get label() {
      return i18n.t('draft.thap')
    },
  },
  {
    value: 'MEDIUM',
    get label() {
      return i18n.t('draft.trungBinh')
    },
  },
  {
    value: 'HIGH',
    get label() {
      return i18n.t('draft.cao')
    },
  },
  {
    value: 'URGENT',
    get label() {
      return i18n.t('draft.khanCap')
    },
  },
]

export const CATEGORY_OPTIONS: ReadonlyArray<{ value: TaskCategory; label: string }> = [
  {
    value: 'STUDY',
    get label() {
      return i18n.t('draft.hocTap')
    },
  },
  {
    value: 'WORK',
    get label() {
      return i18n.t('draft.congViec')
    },
  },
  {
    value: 'PERSONAL',
    get label() {
      return i18n.t('draft.caNhan')
    },
  },
  {
    value: 'PROJECT',
    get label() {
      return i18n.t('draft.duAn')
    },
  },
  {
    value: 'OTHER',
    get label() {
      return i18n.t('draft.khac')
    },
  },
]

export function codePointLength(text: string): number {
  return Array.from(text).length
}

/** Error shown before calling the AI, or null when the text can be sent. */
export function parseTextError(text: string): string | null {
  if (text.trim() === '') return i18n.t('draft.hayNhapMoTaCong')
  if (codePointLength(text) > MAX_PARSE_CODE_POINTS) {
    return i18n.t('draft.toiDaMaxParseCode', { MAX_PARSE_CODE_POINTS })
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
  if (title === '') errors.title = i18n.t('draft.hayNhapTieuDe')
  else if (title.length > MAX_TITLE_LENGTH)
    errors.title = i18n.t('draft.toiDaMaxTitleLength', { MAX_TITLE_LENGTH })

  const minutesText = form.durationMinutes.trim()
  const minutes = /^\d+$/.test(minutesText) ? Number(minutesText) : NaN
  if (!(minutes >= 1 && minutes <= MAX_INT32)) {
    errors.durationMinutes = i18n.t('draft.nhapSoPhutLaSo')
  }

  let deadline: string | undefined
  if (form.deadline !== '') {
    const iso = fromZonedLocalInput(form.deadline, timeZone)
    if (iso === null) errors.deadline = i18n.t('draft.thoiDiemKhongHopLe')
    else deadline = iso
  }

  if (form.priority === '') errors.priority = i18n.t('draft.hayChonMucUuTien')
  if (form.category === '') errors.category = i18n.t('draft.hayChonLoaiCongViec')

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
