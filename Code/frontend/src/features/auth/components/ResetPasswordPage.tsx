import { useState, type FormEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { resetPassword } from '@/features/auth/api/authApi'
import { FormAlert, FormField } from '@/features/auth/components/FormField'
import type { LoginLocationState } from '@/features/auth/components/LoginPage'
import {
  fieldErrorsOf,
  formErrorOf,
  isInvalidTokenLink,
  passwordProblem,
} from '@/features/auth/errors'

const LINK_CLASS =
  'rounded-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring'

/**
 * /reset-password?token=… (UC-05, BR-14). The token is read from the link and sent only in the POST body; it is
 * never stored or logged, and it stays in the address bar so a reload keeps working (TV1, 2026-11-30).
 * On 204 the user continues on /login (without the token query). An unknown, expired or used token switches to the
 * "invalid link" view with a way to ask for a new one.
 */
export function ResetPasswordPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token')?.trim() ?? ''

  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [linkInvalid, setLinkInvalid] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const errors: Record<string, string> = {}
    const problem = passwordProblem(password)
    if (problem) errors.newPassword = problem
    if (!confirm) errors.confirm = 'Vui lòng nhập lại mật khẩu mới.'
    else if (confirm !== password) errors.confirm = 'Mật khẩu nhập lại không khớp.'
    setFieldErrors(errors)
    setFormError(null)
    if (Object.keys(errors).length > 0) return

    setSubmitting(true)
    try {
      await resetPassword({ token, newPassword: password })
      const state: LoginLocationState = { passwordReset: true }
      navigate('/login', { replace: true, state })
    } catch (error) {
      if (isInvalidTokenLink(error)) {
        setLinkInvalid(true)
      } else {
        setFieldErrors(fieldErrorsOf(error))
        setFormError(formErrorOf(error))
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (!token || linkInvalid) {
    return (
      <section aria-labelledby="reset-title">
        <p className="text-xs font-semibold tracking-widest text-primary uppercase">
          Khôi phục tài khoản
        </p>
        <h1 id="reset-title" className="mt-3 text-3xl font-semibold tracking-tight text-foreground">
          Liên kết không hợp lệ
        </h1>
        <p role="alert" className="mt-2 text-muted-foreground">
          {token
            ? 'Liên kết đặt lại mật khẩu không hợp lệ, đã hết hạn hoặc đã được sử dụng.'
            : 'Liên kết đặt lại mật khẩu bị thiếu mã xác nhận.'}{' '}
          Vui lòng yêu cầu một liên kết mới.
        </p>
        <Button asChild className="mt-8 h-11 w-full">
          <Link to="/forgot-password">
            Yêu cầu liên kết mới
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
        <p className="mt-6 text-center text-sm text-muted-foreground">
          <Link to="/login" className={LINK_CLASS}>
            Quay lại đăng nhập
          </Link>
        </p>
      </section>
    )
  }

  return (
    <section aria-labelledby="reset-title">
      <p className="text-xs font-semibold tracking-widest text-primary uppercase">
        Khôi phục tài khoản
      </p>
      <h1 id="reset-title" className="mt-3 text-3xl font-semibold tracking-tight text-foreground">
        Đặt lại mật khẩu
      </h1>
      <p className="mt-2 text-muted-foreground">Chọn mật khẩu mới cho tài khoản của bạn.</p>

      <form noValidate onSubmit={handleSubmit} className="mt-8 space-y-5">
        <FormField
          id="reset-new-password"
          label="Mật khẩu mới"
          type="password"
          autoComplete="new-password"
          placeholder="Tối thiểu 8 ký tự"
          hint="Ít nhất 8 ký tự, có chữ in hoa, chữ số và ký tự đặc biệt (ví dụ @ # ! $ %); tối đa 72 byte (chữ có dấu chiếm nhiều byte hơn)."
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={fieldErrors.newPassword}
          required
        />
        <FormField
          id="reset-confirm-password"
          label="Nhập lại mật khẩu mới"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          error={fieldErrors.confirm}
          required
        />
        <FormAlert message={formError} />
        <Button type="submit" className="h-11 w-full" disabled={submitting}>
          {submitting ? 'Đang lưu…' : 'Đặt lại mật khẩu'}
          {!submitting && <ArrowRight aria-hidden="true" />}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link to="/login" className={LINK_CLASS}>
          Quay lại đăng nhập
        </Link>
      </p>
    </section>
  )
}
