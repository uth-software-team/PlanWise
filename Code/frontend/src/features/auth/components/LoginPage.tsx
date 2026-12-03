import { useState, type FormEvent } from 'react'
import { ArrowRight, Lock, Mail } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { login } from '@/features/auth/api/authApi'
import { FormAlert, FormField } from '@/features/auth/components/FormField'
import { ResendVerification } from '@/features/auth/components/ResendVerification'
import { fieldErrorsOf, formErrorOf, isEmailNotVerified } from '@/features/auth/errors'
import { setCurrentUser } from '@/features/auth/session'
import { setToken } from '@/lib/auth-token'

/** Set by ResetPasswordPage after a successful reset and by VerifyEmailPage after the address is confirmed. */
export type LoginLocationState = { passwordReset?: boolean; emailVerified?: boolean }

function readState(state: unknown): LoginLocationState {
  if (state === null || typeof state !== 'object') return {}
  const { passwordReset, emailVerified } = state as Record<string, unknown>
  return { passwordReset: passwordReset === true, emailVerified: emailVerified === true }
}

/**
 * /login. Stores the token only; PublicOnlyRoute then sends the user to the safe `?redirect=` target.
 * 403 EMAIL_NOT_VERIFIED (right password, address not confirmed) offers to resend the confirmation link to the
 * address that was typed.
 */
export function LoginPage() {
  const { t } = useTranslation()
  const location = useLocation()
  const { passwordReset, emailVerified } = readState(location.state)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  /** The address the last 403 EMAIL_NOT_VERIFIED was for; null hides the resend button. */
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const errors: Record<string, string> = {}
    if (!email.trim()) errors.email = t('auth.validation.emailRequired')
    if (!password) errors.password = t('auth.validation.passwordRequired')
    setFieldErrors(errors)
    setFormError(null)
    setUnverifiedEmail(null)
    if (Object.keys(errors).length > 0) return

    setSubmitting(true)
    try {
      const result = await login({ email: email.trim(), password })
      if (!result.accessToken) {
        setFormError(t('auth.missingTokenSession'))
        return
      }
      setToken(result.accessToken)
      if (result.user) setCurrentUser(result.user, result.accessToken)
    } catch (error) {
      setFieldErrors(fieldErrorsOf(error))
      setFormError(formErrorOf(error))
      if (isEmailNotVerified(error)) setUnverifiedEmail(email.trim())
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section aria-labelledby="login-title">
      <p className="text-xs font-bold tracking-widest text-primary uppercase">
        {t('auth.welcomeBack')}
      </p>
      <h1 id="login-title" className="mt-2 text-3xl font-bold tracking-tight text-foreground">
        {t('auth.loginTitle')}
      </h1>
      <p className="mt-1.5 text-sm text-muted-foreground">{t('auth.loginSubtitle')}</p>

      {emailVerified && (
        <p
          role="status"
          className="mt-5 rounded-xl border border-primary/30 bg-accent px-3.5 py-2.5 text-sm text-accent-foreground"
        >
          {t('auth.emailVerifiedBanner')}
        </p>
      )}
      {passwordReset && (
        <p
          role="status"
          className="mt-5 rounded-xl border border-primary/30 bg-accent px-3.5 py-2.5 text-sm text-accent-foreground"
        >
          {t('auth.passwordResetBanner')}
        </p>
      )}

      <form noValidate onSubmit={handleSubmit} className="mt-6 space-y-4">
        <FormField
          id="login-email"
          label={t('auth.emailLabel')}
          type="email"
          autoComplete="email"
          placeholder={t('auth.emailPlaceholder')}
          startIcon={<Mail className="size-4" />}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={fieldErrors.email}
          required
        />
        <FormField
          id="login-password"
          label={t('auth.passwordLabel')}
          type="password"
          autoComplete="current-password"
          placeholder={t('auth.passwordPlaceholder')}
          startIcon={<Lock className="size-4" />}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={fieldErrors.password}
          required
        />
        <div className="flex justify-end">
          <Link
            to={{ pathname: '/forgot-password', search: location.search }}
            className="rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('auth.forgotPasswordLink')}
          </Link>
        </div>
        <FormAlert message={formError} />
        {unverifiedEmail && <ResendVerification key={unverifiedEmail} email={unverifiedEmail} />}
        <Button
          type="submit"
          className="h-12 w-full rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet text-base font-semibold text-white shadow-md shadow-primary/25 hover:opacity-95"
          disabled={submitting}
        >
          {submitting ? t('auth.loggingIn') : t('auth.loginButton')}
          {!submitting && <ArrowRight aria-hidden="true" className="size-4" />}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {t('auth.noAccount')}{' '}
        <Link
          to={{ pathname: '/register', search: location.search }}
          className="rounded-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('auth.registerNow')}
        </Link>
      </p>
    </section>
  )
}
