import { useState } from 'react'
import { ArrowRight, MailCheck } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { verifyEmail } from '@/features/auth/api/authApi'
import { FormAlert } from '@/features/auth/components/FormField'
import type { LoginLocationState } from '@/features/auth/components/LoginPage'
import { formErrorOf, isInvalidTokenLink } from '@/features/auth/errors'
import { tokenFromHash } from '@/features/auth/verify-link'

const LINK_CLASS =
  'rounded-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring'

/**
 * /verify-email#token=… (TV1 2026-11-30). Opening the page sends nothing: the token is posted only when the user
 * clicks "Xác nhận email", so mail scanners that open links never confirm an address. 204 → /login with state
 * `{ emailVerified: true }`. An unknown, expired or used token, or a missing one, shows the invalid-link view that
 * leads to /register/check-email. The token stays in the fragment so a reload works; it is never stored or logged.
 */
export function VerifyEmailPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const token = tokenFromHash(location.hash)

  const [linkInvalid, setLinkInvalid] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleConfirm() {
    if (submitting) return
    setSubmitting(true)
    setFormError(null)
    try {
      await verifyEmail({ token })
      const state: LoginLocationState = { emailVerified: true }
      navigate('/login', { replace: true, state })
    } catch (error) {
      if (isInvalidTokenLink(error)) setLinkInvalid(true)
      else setFormError(formErrorOf(error))
      setSubmitting(false)
    }
  }

  if (!token || linkInvalid) {
    return (
      <section aria-labelledby="verify-title">
        <p className="text-xs font-semibold tracking-widest text-primary uppercase">
          Xác nhận email
        </p>
        <h1
          id="verify-title"
          className="mt-3 text-3xl font-semibold tracking-tight text-foreground"
        >
          Liên kết không hợp lệ
        </h1>
        <p role="alert" className="mt-2 text-muted-foreground">
          {token
            ? 'Liên kết xác nhận email không hợp lệ, đã hết hạn hoặc đã được sử dụng.'
            : 'Liên kết xác nhận email bị thiếu mã xác nhận.'}{' '}
          Nếu bạn chưa đăng nhập được, hãy yêu cầu một liên kết mới.
        </p>
        <Button asChild className="mt-8 h-11 w-full">
          <Link to="/register/check-email">
            Gửi lại email xác nhận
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
    <section aria-labelledby="verify-title">
      <p className="text-xs font-semibold tracking-widest text-primary uppercase">Xác nhận email</p>
      <h1
        id="verify-title"
        className="mt-3 flex items-center gap-3 text-3xl font-semibold tracking-tight text-foreground"
      >
        <MailCheck aria-hidden="true" className="size-8 shrink-0 text-primary" />
        Kích hoạt tài khoản
      </h1>
      <p className="mt-2 text-muted-foreground">
        Bấm nút dưới đây để xác nhận địa chỉ email và kích hoạt tài khoản PlanWise của bạn.
      </p>

      <div className="mt-8 space-y-5">
        <FormAlert message={formError} />
        <Button type="button" className="h-11 w-full" disabled={submitting} onClick={handleConfirm}>
          {submitting ? 'Đang xác nhận…' : 'Xác nhận email'}
          {!submitting && <ArrowRight aria-hidden="true" />}
        </Button>
      </div>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link to="/login" className={LINK_CLASS}>
          Quay lại đăng nhập
        </Link>
      </p>
    </section>
  )
}
