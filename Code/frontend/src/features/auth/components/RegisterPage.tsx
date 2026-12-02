import { useState, type FormEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { register } from '@/features/auth/api/authApi'
import type { CheckEmailLocationState } from '@/features/auth/components/CheckEmailPage'
import { FormAlert, FormField } from '@/features/auth/components/FormField'
import {
  confirmPasswordProblem,
  emailProblem,
  fieldErrorsOf,
  formErrorOf,
  passwordProblem,
} from '@/features/auth/errors'

/** The browser's IANA time zone, sent with the sign-up; omitted when the browser does not report one. */
function browserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

/**
 * /register. POST /auth/register answers 202 with the same body for a new or a taken email (no account enumeration),
 * and the account can sign in only after confirming the emailed link. So the page never signs in: it always goes on
 * to /register/check-email with the address and the same `?redirect=`.
 */
export function RegisterPage() {
  const location = useLocation()
  const navigate = useNavigate()

  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  function validate(): Record<string, string> {
    const errors: Record<string, string> = {}
    const name = fullName.trim()
    if (!name) errors.fullName = 'Vui lòng nhập họ và tên.'
    else if (name.length > 100) errors.fullName = 'Họ và tên tối đa 100 ký tự.'
    const mail = email.trim()
    const emailError = emailProblem(mail)
    if (emailError) errors.email = emailError
    const problem = passwordProblem(password)
    if (problem) errors.password = problem
    const confirmProblem = confirmPasswordProblem(password, confirm)
    if (confirmProblem) errors.confirm = confirmProblem
    return errors
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const errors = validate()
    setFieldErrors(errors)
    setFormError(null)
    if (Object.keys(errors).length > 0) return

    const mail = email.trim()
    setSubmitting(true)
    try {
      await register({
        email: mail,
        password,
        fullName: fullName.trim(),
        timezone: browserTimezone(),
      })
    } catch (error) {
      setFieldErrors(fieldErrorsOf(error))
      setFormError(formErrorOf(error))
      setSubmitting(false)
      return
    }
    const state: CheckEmailLocationState = { email: mail, justSent: true }
    navigate({ pathname: '/register/check-email', search: location.search }, { state })
  }

  return (
    <section aria-labelledby="register-title">
      <p className="text-xs font-semibold tracking-widest text-primary uppercase">
        Bắt đầu miễn phí
      </p>
      <h1
        id="register-title"
        className="mt-3 text-3xl font-semibold tracking-tight text-foreground"
      >
        Tạo tài khoản
      </h1>
      <p className="mt-2 text-muted-foreground">Tạo không gian để bắt đầu sắp xếp tuần của bạn.</p>

      <form noValidate onSubmit={handleSubmit} className="mt-8 space-y-5">
        <FormField
          id="register-full-name"
          label="Họ và tên"
          autoComplete="name"
          placeholder="Nguyễn Minh Anh"
          maxLength={100}
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          error={fieldErrors.fullName}
          required
        />
        <FormField
          id="register-email"
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="ten@email.com"
          maxLength={255}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={fieldErrors.email}
          required
        />
        <FormField
          id="register-password"
          label="Mật khẩu"
          type="password"
          autoComplete="new-password"
          placeholder="Tối thiểu 8 ký tự"
          hint="Ít nhất 8 ký tự, có chữ in hoa, chữ số và ký tự đặc biệt (ví dụ @ # ! $ %); tối đa 72 byte (chữ có dấu chiếm nhiều byte hơn)."
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={fieldErrors.password}
          required
        />
        <FormField
          id="register-confirm-password"
          label="Nhập lại mật khẩu"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          error={fieldErrors.confirm}
          required
        />
        <FormAlert message={formError} />
        <Button type="submit" className="h-11 w-full" disabled={submitting}>
          {submitting ? 'Đang tạo tài khoản…' : 'Tạo tài khoản'}
          {!submitting && <ArrowRight aria-hidden="true" />}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        Đã có tài khoản?{' '}
        <Link
          to={{ pathname: '/login', search: location.search }}
          className="rounded-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          Đăng nhập
        </Link>
      </p>
    </section>
  )
}
