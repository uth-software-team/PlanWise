import i18n from 'i18next'
import { ApiError } from '@/lib/apiClient'

const FIELD_MESSAGES: Record<string, string> = {
  get title() {
    return i18n.t('tasksErrors.tieuDeKhongDuocDe')
  },
  get description() {
    return i18n.t('tasksErrors.moTaKhongHopLe')
  },
  get deadline() {
    return i18n.t('tasksErrors.hanChotKhongDungDinh')
  },
  get priority() {
    return i18n.t('tasksErrors.vuiLongChonMucDo')
  },
  get category() {
    return i18n.t('tasksErrors.vuiLongChonDanhMuc')
  },
  get estimatedDurationMinutes() {
    return i18n.t('tasksErrors.thoiLuongUocTinhPhai')
  },
  get actualDurationMinutes() {
    return i18n.t('tasksErrors.thoiLuongThucTePhai')
  },
  get version() {
    return i18n.t('tasksErrors.phienBanDuLieuKhong')
  },
}

export function taskFieldErrorsOf(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {}
  const result: Record<string, string> = {}
  for (const [field, message] of Object.entries(error.fieldErrors)) {
    result[field] = FIELD_MESSAGES[field] ?? message
  }
  return result
}

/** 409 codes of the task hierarchy (D19): business refusals, not a stale copy, so no reload offer. */
export const HIERARCHY_ERROR_CODES: readonly string[] = [
  'PARENT_NOT_ELIGIBLE',
  'TASK_HAS_OPEN_CHILDREN',
  'TASK_HAS_CHILDREN',
  'PARENT_FROZEN',
  'HIERARCHY_CYCLE',
  'HIERARCHY_DEPTH_EXCEEDED',
]

export function isHierarchyError(error: unknown): boolean {
  return error instanceof ApiError && HIERARCHY_ERROR_CODES.includes(error.code)
}

export function isStaleVersionError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    !isHierarchyError(error) &&
    (error.status === 409 || error.code === 'STALE_VERSION')
  )
}

export function taskErrorMessageOf(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return i18n.t('tasksErrors.khongKetNoiDuocMay')
  }
  switch (error.code) {
    case 'STALE_VERSION':
      return i18n.t('tasksErrors.duLieuCongViecDa')
    case 'RESOURCE_NOT_FOUND':
      return i18n.t('tasksErrors.khongTimThayCongViec')
    case 'INVALID_INPUT':
      return i18n.t('tasksErrors.vuiLongKiemTraLai')
    case 'INVALID_TIME_RANGE':
      return i18n.t('tasksErrors.mocHanChotBatDau')
    case 'UNAUTHENTICATED':
      return i18n.t('tasksErrors.phienDangNhapDaHet')
    case 'PARENT_NOT_ELIGIBLE':
      return i18n.t('taskHierarchy.errParentNotEligible')
    case 'TASK_HAS_OPEN_CHILDREN':
      return i18n.t('taskHierarchy.errHasOpenChildren')
    case 'TASK_HAS_CHILDREN':
      return i18n.t('taskHierarchy.errHasChildren')
    case 'PARENT_FROZEN':
      return i18n.t('taskHierarchy.errParentFrozen')
    case 'HIERARCHY_CYCLE':
      return i18n.t('taskHierarchy.errCycle')
    case 'HIERARCHY_DEPTH_EXCEEDED':
      return i18n.t('taskHierarchy.errDepth')
    default:
      return error.status === 409
        ? i18n.t('tasksErrors.duLieuCongViecDa2')
        : i18n.t('tasksErrors.daCoLoiXayRa', { errorStatus: error.status })
  }
}
