import { useState } from 'react'
import { MailCheck } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'

import { FormField } from '@/features/auth/components/FormField'
import { ResendVerification } from '@/features/auth/components/ResendVerification'

const LINK_CLASS =
  'rounded-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring'

/** Set by RegisterPage after the 202: the address typed in the form and that a link was just sent to it. */
export type CheckEmailLocationState = { email?: string; justSent?: boolean }

function readState(state: unknown): CheckEmailLocationState {
  if (state === null || typeof state !== 'object') return {}
  const { email, justSent } = state as Record<string, unknown>
  return { email: typeof email === 'string' ? email : undefined, justSent: justSent === true }
}

/**
 * /register/check-email. Shown after every sign-up, new or taken email (the backend answers the same 202), and from
 * the invalid-link view of /verify-email. The address can be corrected before resending.
 */
export function CheckEmailPage() {
  const location = useLocation()
  const { email: initialEmail, justSent } = readState(location.state)
  const [email, setEmail] = useState(initialEmail ?? '')

  return (
    <section aria-labelledby="check-email-title">
      <p className="text-xs font-semibold tracking-widest text-primary uppercase">Xác nhận email</p>
      <h1
        id="check-email-title"
        className="mt-3 flex items-center gap-3 text-3xl font-semibold tracking-tight text-foreground"
      >
        <MailCheck aria-hidden="true" className="size-8 shrink-0 text-primary" />
        Kiểm tra hộp thư của bạn
      </h1>
      {justSent && initialEmail ? (
        <p className="mt-2 text-muted-foreground">
          Nếu email{' '}
          <strong className="font-semibold break-all text-foreground">{initialEmail}</strong> có thể
          dùng để đăng ký, chúng tôi đã gửi một liên kết xác nhận tới đó. Mở email và bấm{' '}
          <strong className="font-semibold text-foreground">Xác nhận email</strong> để kích hoạt tài
          khoản, rồi đăng nhập.
        </p>
      ) : (
        <p className="mt-2 text-muted-foreground">
          Nhập email bạn đã dùng để đăng ký, chúng tôi sẽ gửi lại liên kết xác nhận nếu tài khoản
          chưa được xác nhận.
        </p>
      )}
      <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Liên kết có hiệu lực trong 5 phút và chỉ dùng được một lần.</li>
        <li>Không thấy email? Hãy xem thư mục Spam hoặc Quảng cáo.</li>
      </ul>

      <div className="mt-8 space-y-5">
        <FormField
          id="check-email-address"
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="ten@email.com"
          maxLength={255}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
        <ResendVerification email={email} coolingDown={justSent} />
      </div>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        Đã xác nhận email?{' '}
        <Link to={{ pathname: '/login', search: location.search }} className={LINK_CLASS}>
          Đăng nhập
        </Link>
      </p>
    </section>
  )
}
