import { useState, type FormEvent } from 'react'
import { ArrowRight, Lock, Mail, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation()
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
    if (!name) errors.fullName = t('auth.validation.fullNameRequired')
    else if (name.length > 100) errors.fullName = t('auth.validation.fullNameMax')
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
      <p className="text-xs font-bold tracking-widest text-primary uppercase">
        {t('auth.getStartedFree')}
      </p>
      <h1 id="register-title" className="mt-2 text-3xl font-bold tracking-tight text-foreground">
        {t('auth.registerTitle')}
      </h1>
      <p className="mt-1.5 text-sm text-muted-foreground">{t('auth.registerSubtitle')}</p>

      <form noValidate onSubmit={handleSubmit} className="mt-6 space-y-4">
        <FormField
          id="register-full-name"
          label={t('auth.fullNameLabel')}
          autoComplete="name"
          placeholder={t('auth.fullNamePlaceholder')}
          startIcon={<User className="size-4" />}
          maxLength={100}
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          error={fieldErrors.fullName}
          required
        />
        <FormField
          id="register-email"
          label={t('auth.emailLabel')}
          type="email"
          autoComplete="email"
          placeholder={t('auth.emailPlaceholder')}
          startIcon={<Mail className="size-4" />}
          maxLength={255}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={fieldErrors.email}
          required
        />
        <FormField
          id="register-password"
          label={t('auth.passwordLabel')}
          type="password"
          autoComplete="new-password"
          placeholder={t('auth.passwordPlaceholder')}
          startIcon={<Lock className="size-4" />}
          hint={t('auth.passwordHint')}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={fieldErrors.password}
          required
        />
        <FormField
          id="register-confirm-password"
          label={t('auth.confirmPasswordLabel')}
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
          {submitting ? t('auth.registering') : t('auth.registerButton')}
          {!submitting && <ArrowRight aria-hidden="true" className="size-4" />}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {t('auth.hasAccount')}{' '}
        <Link
          to={{ pathname: '/login', search: location.search }}
          className="rounded-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('auth.loginButton')}
        </Link>
      </p>
    </section>
  )
}
