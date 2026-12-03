import { useState } from 'react'
import { Mail, MailCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation()
  const location = useLocation()
  const { email: initialEmail, justSent } = readState(location.state)
  const [email, setEmail] = useState(initialEmail ?? '')

  return (
    <section aria-labelledby="check-email-title">
      <p className="text-xs font-bold tracking-widest text-primary uppercase">
        {t('auth.verifyEmailLabel')}
      </p>
      <h1
        id="check-email-title"
        className="mt-2 flex items-center gap-2.5 text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
      >
        <MailCheck aria-hidden="true" className="size-7 shrink-0 text-primary" />
        {t('auth.checkInboxTitle')}
      </h1>
      {justSent && initialEmail ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {t('auth.checkInboxDescJustSent', { email: initialEmail })}
        </p>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">{t('auth.checkInboxDescDefault')}</p>
      )}
      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
        <li>{t('auth.checkInboxRule1')}</li>
        <li>{t('auth.checkInboxRule2')}</li>
      </ul>

      <div className="mt-6 space-y-4">
        <FormField
          id="check-email-address"
          label={t('auth.emailLabel')}
          type="email"
          autoComplete="email"
          placeholder={t('auth.emailPlaceholder')}
          startIcon={<Mail className="size-4" />}
          maxLength={255}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
        <ResendVerification email={email} coolingDown={justSent} />
      </div>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {t('auth.alreadyVerified')}{' '}
        <Link to={{ pathname: '/login', search: location.search }} className={LINK_CLASS}>
          {t('auth.loginButton')}
        </Link>
      </p>
    </section>
  )
}
