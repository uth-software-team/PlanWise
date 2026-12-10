import i18n from 'i18next'
import { ApiError } from '@/lib/apiClient'

const FIELD_MESSAGES: Record<string, string> = {
  get title() {
    return i18n.t('availabilityErrors.tieuDeSuKienKhong')
  },
  get note() {
    return i18n.t('availabilityErrors.ghiChuKhongHopLe')
  },
  get recurrenceType() {
    return i18n.t('availabilityErrors.vuiLongChonKieuLap')
  },
  get dayOfWeek() {
    return i18n.t('availabilityErrors.vuiLongChonThuTrong')
  },
  get startTime() {
    return i18n.t('availabilityErrors.gioBatDauKhongHop')
  },
  get endTime() {
    return i18n.t('availabilityErrors.gioKetThucKhongHop')
  },
  get startAt() {
    return i18n.t('availabilityErrors.thoiDiemBatDauKhong')
  },
  get endAt() {
    return i18n.t('availabilityErrors.thoiDiemKetThucKhong')
  },
  get effectiveFrom() {
    return i18n.t('availabilityErrors.ngayBatDauHieuLuc')
  },
  get effectiveUntil() {
    return i18n.t('availabilityErrors.ngayKetThucHieuLuc')
  },
  get active() {
    return i18n.t('availabilityErrors.trangThaiKichHoatKhong')
  },
}

export function availabilityErrorMessageOf(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return i18n.t('availabilityErrors.khongKetNoiDuocMay')
  }
  switch (error.code) {
    case 'INVALID_TIME_RANGE':
      return i18n.t('availabilityErrors.khoangThoiGianKhongHop')
    case 'INVALID_INPUT':
      return i18n.t('availabilityErrors.duLieuNhapChuaHop')
    case 'RESOURCE_NOT_FOUND':
      return i18n.t('availabilityErrors.khongTimThayMucNay')
    case 'STALE_VERSION':
    case 'DATA_CONFLICT':
      return i18n.t('availabilityErrors.duLieuDaThayDoi')
    case 'UNAUTHENTICATED':
      return i18n.t('availabilityErrors.phienDangNhapDaHet')
    default:
      return error.status === 409
        ? i18n.t('availabilityErrors.duLieuXungDotVoi')
        : i18n.t('availabilityErrors.daCoLoiXayRa', { errorStatus: error.status })
  }
}

export function availabilityFieldErrorsOf(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {}
  const result: Record<string, string> = {}
  for (const [field, message] of Object.entries(error.fieldErrors)) {
    result[field] = FIELD_MESSAGES[field] ?? message
  }
  return result
}
