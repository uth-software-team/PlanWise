import { ApiError } from '@/lib/apiClient'

const PASSWORD_RULE_MESSAGE =
  'Mật khẩu cần 8 ký tự trở lên (tối đa 72 byte), có ít nhất 1 chữ in hoa, 1 chữ số và 1 ký tự đặc biệt.'

/** Vietnamese text for a field the backend rejected; the backend's own messages are English. */
const FIELD_MESSAGES: Record<string, string> = {
  email: 'Email không hợp lệ (tối đa 255 ký tự).',
  password: PASSWORD_RULE_MESSAGE,
  newPassword: PASSWORD_RULE_MESSAGE,
  token: 'Liên kết không hợp lệ, đã hết hạn hoặc đã được sử dụng.',
  fullName: 'Họ và tên không được để trống (tối đa 100 ký tự).',
  timezone: 'Múi giờ không hợp lệ.',
  planningStart: 'Cần nhập cả giờ bắt đầu và giờ kết thúc.',
  planningEnd: 'Giờ kết thúc phải sau giờ bắt đầu.',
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
    return 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.'
  }
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 'Email hoặc mật khẩu không đúng.'
    case 'EMAIL_NOT_VERIFIED':
      return 'Email của bạn chưa được xác nhận. Hãy mở liên kết trong email xác nhận, hoặc gửi lại email.'
    case 'TOO_MANY_REQUESTS':
      return 'Bạn đã thử quá nhiều lần. Vui lòng đợi một lúc rồi thử lại.'
    case 'EMAIL_ALREADY_EXISTS':
      return 'Email này đã được dùng cho một tài khoản khác.'
    case 'INVALID_INPUT':
      return 'Vui lòng kiểm tra lại các trường được đánh dấu.'
    case 'INVALID_TIME_RANGE':
      return 'Giờ bắt đầu phải trước giờ kết thúc.'
    case 'UNAUTHENTICATED':
      return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
    default:
      return `Đã có lỗi xảy ra (${error.status}). Vui lòng thử lại.`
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
  if (password.length < PASSWORD_MIN_LENGTH) return 'Mật khẩu cần ít nhất 8 ký tự.'
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return 'Mật khẩu quá dài (tối đa 72 byte; chữ có dấu chiếm nhiều byte hơn).'
  }
  if (!/\p{Lu}/u.test(password)) return 'Mật khẩu cần ít nhất 1 chữ in hoa.'
  if (!/[0-9]/.test(password)) return 'Mật khẩu cần ít nhất 1 chữ số.'
  if (!/[^\p{L}\p{N}\s]/u.test(password))
    return 'Mật khẩu cần ít nhất 1 ký tự đặc biệt (ví dụ @ # ! $ %).'
  return null
}

/** Register "Nhập lại mật khẩu" (BUG-14, TV1 2026-12-03): checked in the browser only, never sent. */
export function confirmPasswordProblem(password: string, confirm: string): string | null {
  if (!confirm) return 'Vui lòng nhập lại mật khẩu.'
  if (confirm !== password) return 'Mật khẩu nhập lại không khớp.'
  return null
}

/** Same shape as CredentialRules.EMAIL_REGEX: no whitespace, one '@', a domain ending in a dot plus 2+ letters. */
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/
export const EMAIL_MAX_LENGTH = 255

/** Checks an already trimmed address. */
export function emailProblem(email: string): string | null {
  if (!email) return 'Vui lòng nhập email.'
  if (email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email)) return 'Email không hợp lệ.'
  return null
}
