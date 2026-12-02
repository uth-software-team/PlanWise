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
      setFieldError('Nhập email của tài khoản cần mời.')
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
        label="Mời thành viên bằng email"
        type="email"
        inputMode="email"
        autoComplete="off"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={fieldError}
        hint="Người được mời phải đã có tài khoản PlanWise và cần chấp nhận lời mời."
      />
      <Button type="submit" className="h-11" disabled={inviting}>
        <Send aria-hidden="true" />
        {inviting ? 'Đang gửi…' : 'Gửi lời mời'}
      </Button>
      <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
        {sent ? `Đã gửi lời mời tới ${sent}.` : ''}
      </p>
    </form>
  )
}
