import type { components } from '@/api/schema'
import { CATEGORY_LABELS, TASK_CATEGORIES, type TaskCategory } from '@/features/tasks/types'

type Schemas = components['schemas']
export type ReferenceLink = Schemas['ReferenceLink']

export const GROUP_TASK_TITLE_MAX = 255
export const GROUP_TASK_DESCRIPTION_MAX = 5000
export const GROUP_TASK_LINKS_MAX = 10
export const GROUP_TASK_URL_MAX = 2048
export const GROUP_TASK_LINK_LABEL_MAX = 120
export const GROUP_TASK_OTHER_LABEL_MAX = 80
export const MAX_INT32 = 2_147_483_647

export type LinkDraft = {
  url: string
  label: string
}

export type LinkRowError = {
  url?: string
  label?: string
}

/** Unicode code point length, matching Java `String.codePointCount`. */
export function codePointCount(text: string): number {
  return Array.from(text).length
}

/** Matches backend `TaskContentNormalizer.normalizeText` (CRLF/CR -> LF, trimmed). */
export function normalizeDescriptionText(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
}

/** Display text of a task category, preserving legacy unlabeled `OTHER` as "Khác". */
export function formatTaskCategory(
  category: TaskCategory | string | undefined,
  categoryOtherLabel?: string | null,
): string {
  if (category === 'OTHER') {
    const custom = typeof categoryOtherLabel === 'string' ? categoryOtherLabel.trim() : ''
    return custom || 'Khác'
  }
  if (category && (TASK_CATEGORIES as readonly string[]).includes(category)) {
    return CATEGORY_LABELS[category as TaskCategory]
  }
  return category || '—'
}

/**
 * Returns null when `raw` is a valid absolute HTTP(S) URL with a valid host, no credentials,
 * no whitespace/control chars, and within 2,048 Unicode code points; otherwise returns a Vietnamese error.
 */
export function validateReferenceUrl(raw: string): string | null {
  const url = raw.trim()
  if (!url) return 'Nhập đường dẫn http:// hoặc https://.'
  if (codePointCount(url) > GROUP_TASK_URL_MAX) {
    return `Đường dẫn tối đa ${GROUP_TASK_URL_MAX} ký tự.`
  }
  for (const ch of url) {
    const code = ch.codePointAt(0) ?? 0
    if (/\s/.test(ch) || code <= 0x1f || code === 0x7f) {
      return 'Đường dẫn không được chứa khoảng trắng hoặc ký tự điều khiển.'
    }
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'Đường dẫn phải là URL http:// hoặc https:// hợp lệ.'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'Đường dẫn phải bắt đầu bằng http:// hoặc https://.'
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return 'Đường dẫn không được chứa thông tin đăng nhập.'
  }
  if (!parsed.hostname) {
    return 'Đường dẫn phải có tên miền hợp lệ.'
  }
  return null
}

/** Safe check before rendering an external `<a href>` link. */
export function isSafeHttpUrl(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && validateReferenceUrl(raw) === null
}

/**
 * Normalizes and validates ordered reference links. Rows where both `url` and `label` are blank
 * are skipped so clearing inputs works naturally; any non-empty row must have a valid HTTP(S) URL.
 */
export function normalizeReferenceLinks(drafts: readonly LinkDraft[]): {
  links: ReferenceLink[]
  rowErrors: Record<number, LinkRowError>
  listError?: string
} {
  const rowErrors: Record<number, LinkRowError> = {}
  const links: ReferenceLink[] = []
  let listError: string | undefined

  drafts.forEach((draft, index) => {
    const rawUrl = typeof draft.url === 'string' ? draft.url.trim() : ''
    const rawLabel = typeof draft.label === 'string' ? draft.label.trim() : ''
    if (!rawUrl && !rawLabel) return

    const urlProblem = validateReferenceUrl(rawUrl)
    const labelProblem =
      rawLabel && codePointCount(rawLabel) > GROUP_TASK_LINK_LABEL_MAX
        ? `Nhãn liên kết tối đa ${GROUP_TASK_LINK_LABEL_MAX} ký tự.`
        : undefined
    if (urlProblem || labelProblem) {
      rowErrors[index] = {
        ...(urlProblem ? { url: urlProblem } : {}),
        ...(labelProblem ? { label: labelProblem } : {}),
      }
      return
    }

    links.push({
      url: rawUrl,
      ...(rawLabel ? { label: rawLabel } : {}),
    })
  })

  if (links.length > GROUP_TASK_LINKS_MAX) {
    listError = `Tối đa ${GROUP_TASK_LINKS_MAX} liên kết tham khảo.`
  }

  return { links, rowErrors, listError }
}

/** Validates `category` and `categoryOtherLabel`; clears the custom label for standard categories. */
export function normalizeCategorySelection(
  category: string,
  rawOtherLabel: string | null | undefined,
  options: { allowUnlabeledLegacyOther?: boolean } = {},
):
  | { ok: true; category: TaskCategory; categoryOtherLabel: string | null }
  | { ok: false; categoryError?: string; otherLabelError?: string } {
  if (!(TASK_CATEGORIES as readonly string[]).includes(category)) {
    return { ok: false, categoryError: 'Chọn loại công việc.' }
  }
  const typed = category as TaskCategory
  if (typed !== 'OTHER') {
    return { ok: true, category: typed, categoryOtherLabel: null }
  }
  const trimmed = typeof rawOtherLabel === 'string' ? rawOtherLabel.trim() : ''
  if (!trimmed) {
    if (options.allowUnlabeledLegacyOther) {
      return { ok: true, category: 'OTHER', categoryOtherLabel: null }
    }
    return { ok: false, otherLabelError: 'Nhập tên cho loại công việc Khác.' }
  }
  if (codePointCount(trimmed) > GROUP_TASK_OTHER_LABEL_MAX) {
    return {
      ok: false,
      otherLabelError: `Tên loại công việc tối đa ${GROUP_TASK_OTHER_LABEL_MAX} ký tự.`,
    }
  }
  return { ok: true, category: 'OTHER', categoryOtherLabel: trimmed }
}

export type GroupTaskEditDraft = {
  title: string
  description: string
  priority: string
  category: string
  categoryOtherLabel: string
  duration: string
  /** Local `datetime-local` input value in the account timezone, or '' for null deadline. */
  deadline: string
  referenceLinks: LinkDraft[]
}

export type GroupTaskEditErrors = {
  title?: string
  description?: string
  priority?: string
  category?: string
  categoryOtherLabel?: string
  duration?: string
  deadline?: string
  referenceLinks?: string
  linkRows?: Record<number, LinkRowError>
}

export type GroupTaskUpdatePayload = Schemas['GroupTaskUpdateRequest']

export function buildGroupTaskUpdate(
  draft: GroupTaskEditDraft,
  loaded: {
    taskVersion: number | null
    description: string
    category: TaskCategory | null
    categoryOtherLabel: string | null
  },
  deadlineResolver: (local: string) => string | null,
): { ok: true; payload: GroupTaskUpdatePayload } | { ok: false; errors: GroupTaskEditErrors } {
  const errors: GroupTaskEditErrors = {}
  const title = draft.title.trim()
  if (!title) errors.title = 'Nhập tiêu đề công việc.'
  else if (codePointCount(title) > GROUP_TASK_TITLE_MAX) {
    errors.title = `Tiêu đề tối đa ${GROUP_TASK_TITLE_MAX} ký tự.`
  }

  const normalizedDraftDesc = normalizeDescriptionText(draft.description)
  const normalizedLoadedDesc = normalizeDescriptionText(loaded.description)
  const descriptionChanged = normalizedDraftDesc !== normalizedLoadedDesc
  if (descriptionChanged && codePointCount(normalizedDraftDesc) > GROUP_TASK_DESCRIPTION_MAX) {
    errors.description = `Mô tả tối đa ${GROUP_TASK_DESCRIPTION_MAX} ký tự.`
  }

  const validPriorities = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const
  if (!(validPriorities as readonly string[]).includes(draft.priority)) {
    errors.priority = 'Chọn mức ưu tiên.'
  }

  const allowUnlabeledLegacyOther =
    loaded.category === 'OTHER' && !loaded.categoryOtherLabel?.trim()
  const catResult = normalizeCategorySelection(draft.category, draft.categoryOtherLabel, {
    allowUnlabeledLegacyOther,
  })
  if (!catResult.ok) {
    if (catResult.categoryError) errors.category = catResult.categoryError
    if (catResult.otherLabelError) errors.categoryOtherLabel = catResult.otherLabelError
  }

  const durationText = draft.duration.trim()
  const duration = /^\d+$/.test(durationText) ? Number(durationText) : NaN
  if (!Number.isSafeInteger(duration) || duration < 1 || duration > MAX_INT32) {
    errors.duration = 'Nhập thời lượng là số nguyên dương (phút).'
  }

  let deadline: string | null = null
  if (draft.deadline.trim() !== '') {
    const resolved = deadlineResolver(draft.deadline)
    if (!resolved) errors.deadline = 'Hạn chót không hợp lệ hoặc không tồn tại ở múi giờ hiện tại.'
    else deadline = resolved
  }

  const linkCheck = normalizeReferenceLinks(draft.referenceLinks)
  if (linkCheck.listError) errors.referenceLinks = linkCheck.listError
  if (Object.keys(linkCheck.rowErrors).length > 0) errors.linkRows = linkCheck.rowErrors

  if (
    loaded.taskVersion === null ||
    !Number.isSafeInteger(loaded.taskVersion) ||
    loaded.taskVersion < 0
  ) {
    errors.title = errors.title ?? 'Thiếu phiên bản công việc. Hãy tải lại chi tiết.'
  }

  if (Object.keys(errors).length > 0 || !catResult.ok || loaded.taskVersion === null) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    payload: {
      taskVersion: loaded.taskVersion,
      title,
      description: normalizedDraftDesc,
      deadline,
      priority: draft.priority as GroupTaskUpdatePayload['priority'],
      category: catResult.category,
      categoryOtherLabel: catResult.categoryOtherLabel,
      estimatedDurationMinutes: duration,
      referenceLinks: linkCheck.links,
    },
  }
}
