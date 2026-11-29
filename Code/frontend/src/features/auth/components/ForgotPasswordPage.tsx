import { useState, type FormEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { forgotPassword } from '@/features/auth/api/authApi'
import { FormAlert, FormField } from '@/features/auth/components/FormField'
import { fieldErrorsOf, formErrorOf } from '@/features/auth/errors'

const LINK_CLASS =
  'rounded-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring'

/**
 * /forgot-password (UC-05, BR-14). The backend answers 202 with the same body for every email, so the page shows the
 * same neutral message whatever was typed and never says whether an account exists.
 */
export function ForgotPasswordPage() {
  const location = useLocation()

  const [email, setEmail] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const mail = email.trim()
    const errors: Record<string, string> = {}
    if (!mail) errors.email = 'Vui lòng nhập email.'
    else if (mail.length > 255 || !mail.includes('@')) errors.email = 'Email không hợp lệ.'
    setFieldErrors(errors)
    setFormError(null)
    setSent(false)
    if (Object.keys(errors).length > 0) return

    setSubmitting(true)
    try {
      await forgotPassword({ email: mail })
      setSent(true)
    } catch (error) {
      setFieldErrors(fieldErrorsOf(error))
      setFormError(formErrorOf(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section aria-labelledby="forgot-title">
      <p className="text-xs font-semibold tracking-widest text-primary uppercase">
        Khôi phục tài khoản
      </p>
      <h1 id="forgot-title" className="mt-3 text-3xl font-semibold tracking-tight text-foreground">
        Quên mật khẩu
      </h1>
      <p className="mt-2 text-muted-foreground">
        Nhập email tài khoản của bạn để nhận liên kết đặt lại mật khẩu.
      </p>

      <div role="status" aria-live="polite">
        {sent && (
          <p className="mt-6 rounded-md border border-primary/30 bg-accent px-3 py-2 text-sm text-accent-foreground">
            Nếu email này đã được đăng ký, chúng tôi đã gửi liên kết đặt lại mật khẩu tới hộp thư
            của bạn (hãy xem cả thư mục Spam). Liên kết chỉ dùng được một lần và hết hạn sau 30
            phút.
          </p>
        )}
      </div>

      <form noValidate onSubmit={handleSubmit} className="mt-8 space-y-5">
        <FormField
          id="forgot-email"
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
        <FormAlert message={formError} />
        <Button type="submit" className="h-11 w-full" disabled={submitting}>
          {submitting ? 'Đang gửi…' : sent ? 'Gửi lại liên kết' : 'Gửi liên kết đặt lại'}
          {!submitting && <ArrowRight aria-hidden="true" />}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        Đã nhớ mật khẩu?{' '}
        <Link to={{ pathname: '/login', search: location.search }} className={LINK_CLASS}>
          Đăng nhập
        </Link>
      </p>
    </section>
  )
}
