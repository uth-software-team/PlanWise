import { useState } from 'react'
import { ArrowRight, MailCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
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
 * clicks the confirm button, so mail scanners that open links never confirm an address. 204 → /login with state
 * `{ emailVerified: true }`. An unknown, expired or used token, or a missing one, shows the invalid-link view that
 * leads to /register/check-email. The token stays in the fragment so a reload works; it is never stored or logged.
 */
export function VerifyEmailPage() {
  const { t } = useTranslation()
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
        <p className="text-xs font-bold tracking-widest text-primary uppercase">
          {t('auth.verifyEmailLabel')}
        </p>
        <h1 id="verify-title" className="mt-2 text-3xl font-bold tracking-tight text-foreground">
          {t('auth.invalidLinkTitle')}
        </h1>
        <p role="alert" className="mt-2 text-sm text-muted-foreground">
          {token ? t('auth.invalidVerifyLink') : t('auth.missingVerifyToken')}
        </p>
        <Button
          asChild
          className="mt-6 h-12 w-full rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet text-base font-semibold text-white shadow-md shadow-primary/25 hover:opacity-95"
        >
          <Link to="/register/check-email">
            {t('auth.resendVerifyButton')}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </Button>
        <p className="mt-6 text-center text-sm text-muted-foreground">
          <Link to="/login" className={LINK_CLASS}>
            {t('auth.backToLogin')}
          </Link>
        </p>
      </section>
    )
  }

  return (
    <section aria-labelledby="verify-title">
      <p className="text-xs font-bold tracking-widest text-primary uppercase">
        {t('auth.verifyEmailLabel')}
      </p>
      <h1
        id="verify-title"
        className="mt-2 flex items-center gap-2.5 text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
      >
        <MailCheck aria-hidden="true" className="size-7 shrink-0 text-primary" />
        {t('auth.activateTitle')}
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">{t('auth.activateSubtitle')}</p>

      <div className="mt-6 space-y-4">
        <FormAlert message={formError} />
        <Button
          type="button"
          className="h-12 w-full rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet text-base font-semibold text-white shadow-md shadow-primary/25 hover:opacity-95"
          disabled={submitting}
          onClick={handleConfirm}
        >
          {submitting ? t('auth.confirmingEmail') : t('auth.confirmEmailButton')}
          {!submitting && <ArrowRight aria-hidden="true" className="size-4" />}
        </Button>
      </div>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link to="/login" className={LINK_CLASS}>
          {t('auth.backToLogin')}
        </Link>
      </p>
    </section>
  )
}
