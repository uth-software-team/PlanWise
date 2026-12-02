import { useState, type FormEvent } from 'react'
import { ArrowRight, Mail } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { forgotPassword } from '@/features/auth/api/authApi'
import { FormAlert, FormField } from '@/features/auth/components/FormField'
import { emailProblem, fieldErrorsOf, formErrorOf } from '@/features/auth/errors'

const LINK_CLASS =
  'rounded-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring'

/**
 * /forgot-password (UC-05, BR-14). The backend answers 202 with the same body for every email, so the page shows the
 * same neutral message whatever was typed and never says whether an account exists.
 */
export function ForgotPasswordPage() {
  const { t } = useTranslation()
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
    const emailError = emailProblem(mail)
    if (emailError) errors.email = emailError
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
      <p className="text-xs font-bold tracking-widest text-primary uppercase">
        {t('auth.recoveryLabel')}
      </p>
      <h1 id="forgot-title" className="mt-2 text-3xl font-bold tracking-tight text-foreground">
        {t('auth.forgotTitle')}
      </h1>
      <p className="mt-1.5 text-sm text-muted-foreground">{t('auth.forgotSubtitle')}</p>

      <div role="status" aria-live="polite">
        {sent && (
          <p className="mt-5 rounded-xl border border-primary/30 bg-accent px-3.5 py-2.5 text-sm text-accent-foreground">
            {t('auth.forgotSuccess')}
          </p>
        )}
      </div>

      <form noValidate onSubmit={handleSubmit} className="mt-6 space-y-4">
        <FormField
          id="forgot-email"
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
        <FormAlert message={formError} />
        <Button
          type="submit"
          className="h-12 w-full rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet text-base font-semibold text-white shadow-md shadow-primary/25 hover:opacity-95"
          disabled={submitting}
        >
          {submitting
            ? t('auth.sending')
            : sent
              ? t('auth.resendResetLink')
              : t('auth.sendResetLink')}
          {!submitting && <ArrowRight aria-hidden="true" className="size-4" />}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {t('auth.rememberedPassword')}{' '}
        <Link to={{ pathname: '/login', search: location.search }} className={LINK_CLASS}>
          {t('auth.loginButton')}
        </Link>
      </p>
    </section>
  )
}
