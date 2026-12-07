import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import { Mail } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { resendVerification } from '@/features/auth/api/authApi'
import { FormAlert } from '@/features/auth/components/FormField'
import { emailProblem, formErrorOf } from '@/features/auth/errors'

/** Same as the backend per-email cooldown (`app.auth.rate-limit.email-cooldown`, 60 s). */
const RESEND_COOLDOWN_SECONDS = 60

/** Seconds left before the button can be used again; counts down once a second while above 0. */
function useCooldown(initial: number): [number, (seconds: number) => void] {
  const [left, setLeft] = useState(initial)
  useEffect(() => {
    if (left <= 0) return
    const timer = window.setTimeout(() => setLeft((value) => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [left])
  return [left, setLeft]
}

type Props = {
  /** Address to send the new link to; the button is disabled while it is not a plausible email. */
  email: string
  /** Start with the cooldown running, e.g. right after a sign-up already sent a link. */
  coolingDown?: boolean
  className?: string
}

/**
 * "Gửi lại email xác nhận". The backend answers 202 with the same body for every email, so the confirmation text never
 * says whether the address has an account. The countdown lives in the button label only (no live region per tick);
 * one status message is announced after each send.
 */
export function ResendVerification({ email, coolingDown = false, className }: Props) {
  const { t } = useTranslation()
  const [cooldown, startCooldown] = useCooldown(coolingDown ? RESEND_COOLDOWN_SECONDS : 0)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mail = email.trim()
  const plausible = emailProblem(mail) === null

  async function handleClick() {
    if (!plausible || sending || cooldown > 0) return
    setSending(true)
    setError(null)
    setSent(false)
    try {
      await resendVerification({ email: mail })
      setSent(true)
      startCooldown(RESEND_COOLDOWN_SECONDS)
    } catch (caught) {
      setError(formErrorOf(caught))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className={className}>
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full"
        disabled={!plausible || sending || cooldown > 0}
        onClick={handleClick}
      >
        <Mail aria-hidden="true" />
        {sending
          ? t('resendVerification.dangGui')
          : cooldown > 0
            ? t('resendVerification.guiLaiEmailXacNhan', { cooldown })
            : t('resendVerification.guiLaiEmailXacNhan2')}
      </Button>
      <div role="status" aria-atomic="true" className="mt-3 empty:mt-0">
        {sent && (
          <p className="rounded-md border border-primary/30 bg-accent px-3 py-2 text-sm text-accent-foreground">
            {t('resendVerification.neuEmailNayThuocMot')}
          </p>
        )}
      </div>
      {error && (
        <div className="mt-3">
          <FormAlert message={error} />
        </div>
      )}
    </div>
  )
}
