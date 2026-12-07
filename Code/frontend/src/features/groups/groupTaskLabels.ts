import i18n from 'i18next'
import { ApiError } from '@/lib/apiClient'

import type { GroupTaskAssignmentStatus } from './api/groupTasksApi'

export function unassignedLabel(): string {
  return i18n.t('groupTaskLabels.unassigned')
}

const ASSIGNMENT_STATUS_LABEL: Record<GroupTaskAssignmentStatus, string> = {
  get PENDING() {
    return i18n.t('groupTaskLabels.choChapNhan')
  },
  get ACCEPTED() {
    return i18n.t('groupTaskLabels.daChapNhan')
  },
}

export function assignmentStatusLabel(status: GroupTaskAssignmentStatus): string {
  return ASSIGNMENT_STATUS_LABEL[status] ?? status
}

/** Vietnamese message of a failed group task GET (`list` or `detail`). */
export function groupTaskErrorOf(error: unknown, kind: 'list' | 'detail'): string {
  if (!(error instanceof ApiError)) return i18n.t('groupTaskLabels.khongKetNoiDuocMay')
  if (error.code === 'FORBIDDEN' || error.status === 403) {
    return i18n.t('groupTaskLabels.banKhongPhaiThanhVien')
  }
  if (error.code === 'RESOURCE_NOT_FOUND' || error.status === 404) {
    return kind === 'detail'
      ? i18n.t('groupTaskLabels.khongTimThayCongViec')
      : i18n.t('groupTaskLabels.khongTimThayNhom')
  }
  return kind === 'detail'
    ? i18n.t('groupTaskLabels.khongTaiDuocChiTiet', { errorStatus: error.status })
    : i18n.t('groupTaskLabels.khongTaiDuocCongViec', { errorStatus: error.status })
}

/** Vietnamese message of a failed group task PUT (`update`). */
export function groupTaskUpdateErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) return i18n.t('groupTaskLabels.khongKetNoiDuocMay2')
  if (error.code === 'STALE_VERSION') {
    return i18n.t('groupTaskLabels.congViecDaDuocCap')
  }
  if (error.code === 'DATA_CONFLICT') {
    return i18n.t('groupTaskLabels.khongTheChinhSuaCong')
  }
  if (error.code === 'FORBIDDEN' || error.status === 403) {
    return i18n.t('groupTaskLabels.chiTruongNhomHienTai')
  }
  if (error.code === 'RESOURCE_NOT_FOUND' || error.status === 404) {
    return i18n.t('groupTaskLabels.khongTimThayCongViec2')
  }
  if (error.code === 'INVALID_INPUT' || error.status === 400) {
    return i18n.t('groupTaskLabels.duLieuChuaHopLe')
  }
  return i18n.t('groupTaskLabels.khongLuuDuocThayDoi', { errorStatus: error.status })
}
