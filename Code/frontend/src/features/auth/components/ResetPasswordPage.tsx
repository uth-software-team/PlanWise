import { useState, type FormEvent } from 'react'
import { ArrowRight, Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { resetPassword } from '@/features/auth/api/authApi'
import { FormAlert, FormField } from '@/features/auth/components/FormField'
import type { LoginLocationState } from '@/features/auth/components/LoginPage'
import {
  confirmPasswordProblem,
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
  const { t } = useTranslation()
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
    const confirmProblem = confirmPasswordProblem(password, confirm)
    if (confirmProblem) errors.confirm = confirmProblem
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
        <p className="text-xs font-bold tracking-widest text-primary uppercase">
          {t('auth.recoveryLabel')}
        </p>
        <h1 id="reset-title" className="mt-2 text-3xl font-bold tracking-tight text-foreground">
          {t('auth.invalidLinkTitle')}
        </h1>
        <p role="alert" className="mt-2 text-sm text-muted-foreground">
          {token ? t('auth.invalidResetLink') : t('auth.missingResetToken')}
        </p>
        <Button
          asChild
          className="mt-6 h-12 w-full rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet text-base font-semibold text-white shadow-md shadow-primary/25 hover:opacity-95"
        >
          <Link to="/forgot-password">
            {t('auth.requestNewLink')}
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
    <section aria-labelledby="reset-title">
      <p className="text-xs font-bold tracking-widest text-primary uppercase">
        {t('auth.recoveryLabel')}
      </p>
      <h1 id="reset-title" className="mt-2 text-3xl font-bold tracking-tight text-foreground">
        {t('auth.resetTitle')}
      </h1>
      <p className="mt-1.5 text-sm text-muted-foreground">{t('auth.resetSubtitle')}</p>

      <form noValidate onSubmit={handleSubmit} className="mt-6 space-y-4">
        <FormField
          id="reset-new-password"
          label={t('auth.newPasswordLabel')}
          type="password"
          autoComplete="new-password"
          placeholder={t('auth.passwordPlaceholder')}
          startIcon={<Lock className="size-4" />}
          hint={t('auth.passwordHint')}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={fieldErrors.newPassword}
          required
        />
        <FormField
          id="reset-confirm-password"
          label={t('auth.confirmNewPasswordLabel')}
          type="password"
          autoComplete="new-password"
          placeholder={t('auth.confirmPasswordPlaceholder')}
          startIcon={<Lock className="size-4" />}
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          error={fieldErrors.confirm}
          required
        />
        <FormAlert message={formError} />
        <Button
          type="submit"
          className="h-12 w-full rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet text-base font-semibold text-white shadow-md shadow-primary/25 hover:opacity-95"
          disabled={submitting}
        >
          {submitting ? t('auth.resetting') : t('auth.resetButton')}
          {!submitting && <ArrowRight aria-hidden="true" className="size-4" />}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link to="/login" className={LINK_CLASS}>
          {t('auth.backToLogin')}
        </Link>
      </p>
    </section>
  )
}
