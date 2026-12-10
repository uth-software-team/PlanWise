import { useTranslation } from 'react-i18next'
import { useState, type FormEvent } from 'react'
import { Send } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { FormAlert, FormField } from '@/features/auth/components/FormField'

import { groupFieldErrorsOf, inviteErrorOf } from '../errors'
import { inviteByEmail } from '../groupInvitationsStore'

/**
 * LEADER only: invites an existing account by email (WP-2a). Nothing changes in the group until the person accepts.
 * The button is disabled while an invitation (and the reload after it) is in flight, and the store answers `busy`
 * to a second submit, so a double click sends one request.
 */
export function InviteMemberForm({ inviting }: { inviting: boolean }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [fieldError, setFieldError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | null>(null)
  const [sent, setSent] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = email.trim()
    setSent(null)
    setFormError(null)
    if (!value || !value.includes('@')) {
      setFieldError(t('inviteMemberForm.nhapEmailCuaTaiKhoan'))
      return
    }
    setFieldError(undefined)
    const result = await inviteByEmail(value)
    // `stale` (another page, group or account) and `busy` show nothing.
    if (result.status === 'ok') {
      setEmail('')
      setSent(value)
    } else if (result.status === 'error') {
      const fields = groupFieldErrorsOf(result.error)
      if (fields.email) setFieldError(fields.email)
      else setFormError(inviteErrorOf(result.error))
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-3">
      <FormAlert message={formError} />
      <FormField
        id="invite-email"
        label={t('inviteMemberForm.moiThanhVienBangEmail')}
        type="email"
        inputMode="email"
        autoComplete="off"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={fieldError}
        hint={t('inviteMemberForm.nguoiDuocMoiPhaiDa')}
      />
      <Button type="submit" className="h-11" disabled={inviting}>
        <Send aria-hidden="true" />
        {inviting ? t('inviteMemberForm.dangGui') : t('inviteMemberForm.guiLoiMoi')}
      </Button>
      <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
        {sent ? t('inviteMemberForm.daGuiLoiMoiToi', { sent }) : ''}
      </p>
    </form>
  )
}
