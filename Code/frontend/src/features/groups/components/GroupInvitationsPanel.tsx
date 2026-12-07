import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { useAccountZone } from '@/features/auth/session'
import { formatInstant } from '@/lib/datetime'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { RefreshCw, Undo2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

import { isValidId, type GroupInvitation } from '../api/invitationsApi'
import { invitationLoadErrorOf, revokeInvitationErrorOf } from '../errors'
import {
  openGroupInvitations,
  reloadGroupInvitations,
  revokePending,
  useGroupInvitations,
} from '../groupInvitationsStore'
import { invitationStatusLabel, invitationStatusVariant } from '../labels'
import { InviteMemberForm } from './InviteMemberForm'

function recipientName(invitation: GroupInvitation): string {
  return (
    invitation.recipientFullName ||
    invitation.recipientEmail ||
    i18n.t('groupInvitationsPanel.nguoiDuocMoi')
  )
}

/**
 * LEADER only (mounted by the group page for the LEADER): the email invitation form and the PENDING invitations with
 * "Thu hồi". The store follows rules B2, so a late result of another group or account is never shown.
 */
export function GroupInvitationsPanel({ groupId }: { groupId: number }) {
  const { t } = useTranslation()
  const zone = useAccountZone()
  const { status, items, error, inviting, busyIds } = useGroupInvitations()
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => openGroupInvitations(groupId), [groupId])

  async function revoke(invitation: GroupInvitation & { id: number }) {
    setNotice(null)
    const result = await revokePending(invitation.id)
    if (result.status === 'error') setNotice(revokeInvitationErrorOf(result.error))
  }

  const loading = status === 'idle' || (status === 'loading' && items.length === 0)

  return (
    <div className="rounded-xl border border-border bg-card p-6">
      <h2 className="text-lg font-semibold text-foreground">
        {t('groupInvitationsPanel.moiThanhVien')}
      </h2>
      <div className="mt-4">
        <InviteMemberForm inviting={inviting} />
      </div>

      <h3 id="pending-invitations-heading" className="mt-6 text-base font-semibold text-foreground">
        {t('groupInvitationsPanel.loiMoiDangCho')}
        {status === 'ready' && (
          <span className="ml-1 font-normal text-muted-foreground">({items.length})</span>
        )}
      </h3>

      <p role="status" aria-live="polite" className="mt-2 min-h-5 text-sm text-destructive">
        {notice}
      </p>

      {loading && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {t('groupInvitationsPanel.dangTaiLoiMoi')}
        </p>
      )}

      {status === 'forbidden' && (
        <p role="alert" className="mt-2 text-sm text-muted-foreground">
          {t('groupInvitationsPanel.banKhongConQuyenXem')}
        </p>
      )}

      {status === 'error' && (
        <div
          role="alert"
          className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive-border bg-destructive-soft p-4 text-sm text-destructive-soft-foreground"
        >
          <span>{invitationLoadErrorOf(error)}</span>
          <Button type="button" variant="outline" className="h-11" onClick={reloadGroupInvitations}>
            <RefreshCw aria-hidden="true" />
            {t('groupInvitationsPanel.thuLai')}
          </Button>
        </div>
      )}

      {status === 'ready' && items.length === 0 && (
        <p className="mt-2 rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
          {t('groupInvitationsPanel.chuaCoLoiMoiNao')}
        </p>
      )}

      {items.length > 0 && (
        <ul aria-labelledby="pending-invitations-heading" className="mt-2 space-y-2">
          {items.map((invitation) => {
            const id = invitation.id as number
            const name = recipientName(invitation)
            return (
              <li
                key={id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">{name}</p>
                  {invitation.recipientEmail && invitation.recipientEmail !== name && (
                    <p className="truncate text-xs text-muted-foreground">
                      {invitation.recipientEmail}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatInstant(invitation.createdAt, zone)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={invitationStatusVariant(invitation.status)}>
                    {invitationStatusLabel(invitation.status)}
                  </Badge>
                  <Button
                    asChild
                    variant="ghost"
                    className="h-11 text-primary"
                    aria-label={t('groupInvitationsPanel.xemLoiMoiGuiToi', { name })}
                  >
                    <Link to={`/groups/invitations/${id}`}>{t('common.view')}</Link>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11"
                    disabled={busyIds.includes(id) || !isValidId(id)}
                    aria-label={t('groupInvitationsPanel.thuHoiLoiMoiGui', { name })}
                    onClick={() => void revoke({ ...invitation, id })}
                  >
                    <Undo2 aria-hidden="true" />
                    {t('groupInvitationsPanel.thuHoi')}
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
