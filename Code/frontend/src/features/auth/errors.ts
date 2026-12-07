import i18n from 'i18next'
import { ApiError } from '@/lib/apiClient'

function passwordRuleMessage(): string {
  return i18n.t('authErrors.passwordRule')
}

/** Vietnamese text for a field the backend rejected; the backend's own messages are English. */
const FIELD_MESSAGES: Record<string, string> = {
  get email() {
    return i18n.t('authErrors.emailKhongHopLeToi')
  },
  get password() {
    return passwordRuleMessage()
  },
  get newPassword() {
    return passwordRuleMessage()
  },
  get token() {
    return i18n.t('authErrors.lienKetKhongHopLe')
  },
  get fullName() {
    return i18n.t('authErrors.hoVaTenKhongDuoc')
  },
  get timezone() {
    return i18n.t('authErrors.muiGioKhongHopLe')
  },
  get planningStart() {
    return i18n.t('authErrors.canNhapCaGioBat')
  },
  get planningEnd() {
    return i18n.t('authErrors.gioKetThucPhaiSau')
  },
}

/** Field errors of a 400, translated; unknown fields keep the backend message. */
export function fieldErrorsOf(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {}
  const result: Record<string, string> = {}
  for (const [field, message] of Object.entries(error.fieldErrors)) {
    if (field === 'planningEnd' && error.code === 'INVALID_INPUT') {
      result[field] = FIELD_MESSAGES.planningStart
    } else {
      result[field] = FIELD_MESSAGES[field] ?? message
    }
  }
  return result
}

/**
 * A reset or an email confirmation that failed because the link's token is unknown, expired or already used
 * (400 INVALID_INPUT, `token`).
 */
export function isInvalidTokenLink(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 400 &&
    error.code === 'INVALID_INPUT' &&
    'token' in error.fieldErrors
  )
}

/** Sign-in refused because the address is not confirmed yet (403, right password only). */
export function isEmailNotVerified(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.code === 'EMAIL_NOT_VERIFIED'
}

/** One message for the form as a whole. */
export function formErrorOf(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return i18n.t('authErrors.khongKetNoiDuocMay')
  }
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return i18n.t('authErrors.emailHoacMatKhauKhong')
    case 'EMAIL_NOT_VERIFIED':
      return i18n.t('authErrors.emailCuaBanChuaDuoc')
    case 'TOO_MANY_REQUESTS':
      return i18n.t('authErrors.banDaThuQuaNhieu')
    case 'EMAIL_ALREADY_EXISTS':
      return i18n.t('authErrors.emailNayDaDuocDung')
    case 'INVALID_INPUT':
      return i18n.t('authErrors.vuiLongKiemTraLai')
    case 'INVALID_TIME_RANGE':
      return i18n.t('authErrors.gioBatDauPhaiTruoc')
    case 'UNAUTHENTICATED':
      return i18n.t('authErrors.phienDangNhapDaHet')
    default:
      return i18n.t('authErrors.daCoLoiXayRa', { errorStatus: error.status })
  }
}

/**
 * Backend rules (RegisterRequest, ResetPasswordRequest, CredentialRules.java): at least 8 characters, at most 72 bytes
 * in UTF-8 (BCrypt), with at least one uppercase letter, one digit 0-9 and one special character (not a letter, digit
 * or whitespace). Keep in sync with CredentialRules.PASSWORD_REGEX.
 */
export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_BYTES = 72

export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return i18n.t('authErrors.matKhauCanItNhat')
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return i18n.t('authErrors.matKhauQuaDaiToi')
  }
  if (!/\p{Lu}/u.test(password)) return i18n.t('authErrors.matKhauCanItNhat2')
  if (!/[0-9]/.test(password)) return i18n.t('authErrors.matKhauCanItNhat3')
  if (!/[^\p{L}\p{N}\s]/u.test(password)) return i18n.t('authErrors.matKhauCanItNhat4')
  return null
}

/** Register "Nhập lại mật khẩu" (BUG-14, TV1 2026-12-03): checked in the browser only, never sent. */
export function confirmPasswordProblem(password: string, confirm: string): string | null {
  if (!confirm) return i18n.t('authErrors.vuiLongNhapLaiMat')
  if (confirm !== password) return i18n.t('authErrors.matKhauNhapLaiKhong')
  return null
}

/** Same shape as CredentialRules.EMAIL_REGEX: no whitespace, one '@', a domain ending in a dot plus 2+ letters. */
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/
export const EMAIL_MAX_LENGTH = 255

/** Checks an already trimmed address. */
export function emailProblem(email: string): string | null {
  if (!email) return i18n.t('authErrors.vuiLongNhapEmail')
  if (email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email))
    return i18n.t('authErrors.emailKhongHopLe')
  return null
}
