import { networkMessage } from '@/i18n/messages'
import i18n from 'i18next'
import { ApiError } from '@/lib/apiClient'

/** Vietnamese text for a group-form field the backend rejected (GroupRequest, GroupInvitationRequest). */
const FIELD_MESSAGES: Record<string, string> = {
  get groupName() {
    return i18n.t('groupsErrors.tenNhomKhongDuocDe')
  },
  get description() {
    return i18n.t('groupsErrors.moTaKhongHopLe')
  },
  get email() {
    return i18n.t('groupsErrors.emailKhongHopLeToi')
  },
}

export function groupFieldErrorsOf(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {}
  const result: Record<string, string> = {}
  for (const [field, message] of Object.entries(error.fieldErrors)) {
    result[field] = FIELD_MESSAGES[field] ?? message
  }
  return result
}

/** Loading the group list or one group. */
export function loadErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  switch (error.code) {
    case 'FORBIDDEN':
      return i18n.t('groupsErrors.banKhongPhaiThanhVien')
    case 'RESOURCE_NOT_FOUND':
      return i18n.t('groupsErrors.khongTimThayNhom')
    default:
      return i18n.t('groupsErrors.khongTaiDuocDuLieu', { errorStatus: error.status })
  }
}

export function createGroupErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  if (error.code === 'INVALID_INPUT') return i18n.t('groupsErrors.vuiLongKiemTraLai')
  return i18n.t('groupsErrors.khongTaoDuocNhomErrorstatus', { errorStatus: error.status })
}

/** Inviting by email (WP-2a). The invitation list was reloaded for 403/404/409 before this is shown. */
export function inviteErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  switch (error.code) {
    case 'INVALID_INPUT':
      return i18n.t('groupsErrors.emailKhongHopLe')
    case 'RESOURCE_NOT_FOUND':
      return i18n.t('groupsErrors.khongTimThayTaiKhoan')
    case 'DATA_CONFLICT':
      return i18n.t('groupsErrors.khongTheMoiNguoiNay')
    case 'FORBIDDEN':
      return i18n.t('groupsErrors.banKhongConQuyenMoi')
    case 'TOO_MANY_REQUESTS':
      // Audit TGE-02: at most 20 invitation attempts per inviter per hour.
      return i18n.t('groupsErrors.moiQuaNhieu')
    default:
      return i18n.t('groupsErrors.khongGuiDuocLoiMoi', { errorStatus: error.status })
  }
}

/** The LEADER revokes a PENDING invitation. The list was reloaded for 403/404/409 before this is shown. */
export function revokeInvitationErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  switch (error.code) {
    case 'DATA_CONFLICT':
      return i18n.t('groupsErrors.loiMoiKhongConO')
    case 'RESOURCE_NOT_FOUND':
      return i18n.t('groupsErrors.khongTimThayLoiMoi')
    case 'FORBIDDEN':
      return i18n.t('groupsErrors.banKhongConQuyenThu')
    default:
      return i18n.t('groupsErrors.khongThuHoiDuocLoi', { errorStatus: error.status })
  }
}

/** Loading the invitation list, the inbox or one invitation. */
export function invitationLoadErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  return i18n.t('groupsErrors.khongTaiDuocLoiMoi', { errorStatus: error.status })
}

/** Accept, decline or revoke on the detail page that was not a plain success. */
export function invitationActionErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  if (error.code === 'DATA_CONFLICT') return i18n.t('groupsErrors.loiMoiDaThayDoi')
  if (error.code === 'RESOURCE_NOT_FOUND') return i18n.t('groupsErrors.loiMoiKhongConKha')
  return i18n.t('groupsErrors.khongThucHienDuocErrorstatus', { errorStatus: error.status })
}

/** LEADER removes a MEMBER. The group was reloaded for 403/404/409 before this is shown. */
export function removeMemberErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  switch (error.code) {
    case 'FORBIDDEN':
      return i18n.t('groupsErrors.banKhongConLaTruong')
    case 'RESOURCE_NOT_FOUND':
      return i18n.t('groupsErrors.nguoiNayKhongConTrong')
    case 'DATA_CONFLICT':
      return i18n.t('groupsErrors.khongTheXoaTruongNhom')
    default:
      return i18n.t('groupsErrors.khongXoaDuocThanhVien', { errorStatus: error.status })
  }
}

/** LEADER hands leadership over. The group was reloaded for 403/404/409 before this is shown. */
export function transferErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  switch (error.code) {
    case 'FORBIDDEN':
      return i18n.t('groupsErrors.banKhongConLaTruong')
    case 'RESOURCE_NOT_FOUND':
      return i18n.t('groupsErrors.nguoiNayKhongConDu')
    case 'DATA_CONFLICT':
      return i18n.t('groupsErrors.khongTheChuyenQuyenCho')
    default:
      return i18n.t('groupsErrors.khongChuyenDuocQuyenErrorstatus', { errorStatus: error.status })
  }
}

/** Leaving the group. The group was reloaded for 403/404/409 (incl. STALE_VERSION) before this is shown. */
export function leaveErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  switch (error.code) {
    case 'STALE_VERSION':
      return i18n.t('groupsErrors.thongTinNhomVuaThay')
    case 'DATA_CONFLICT':
      return i18n.t('groupsErrors.nhomChuaCoAiNhan')
    case 'FORBIDDEN':
      return i18n.t('groupsErrors.banKhongConLaThanh')
    default:
      return i18n.t('groupsErrors.khongRoiDuocNhomErrorstatus', { errorStatus: error.status })
  }
}
