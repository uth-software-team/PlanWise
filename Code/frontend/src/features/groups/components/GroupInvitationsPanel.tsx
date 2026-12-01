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

function formatTime(iso: string | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('vi-VN')
}

function recipientName(invitation: GroupInvitation): string {
  return invitation.recipientFullName || invitation.recipientEmail || 'Người được mời'
}

/**
 * LEADER only (mounted by the group page for the LEADER): the email invitation form and the PENDING invitations with
 * "Thu hồi". The store follows rules B2, so a late result of another group or account is never shown.
 */
export function GroupInvitationsPanel({ groupId }: { groupId: number }) {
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
      <h2 className="text-lg font-semibold text-foreground">Mời thành viên</h2>
      <div className="mt-4">
        <InviteMemberForm inviting={inviting} />
      </div>

      <h3 id="pending-invitations-heading" className="mt-6 text-base font-semibold text-foreground">
        Lời mời đang chờ
        {status === 'ready' && (
          <span className="ml-1 font-normal text-muted-foreground">({items.length})</span>
        )}
      </h3>

      <p role="status" aria-live="polite" className="mt-2 min-h-5 text-sm text-destructive">
        {notice}
      </p>

      {loading && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          Đang tải lời mời…
        </p>
      )}

      {status === 'forbidden' && (
        <p role="alert" className="mt-2 text-sm text-muted-foreground">
          Bạn không còn quyền xem lời mời của nhóm này.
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
            Thử lại
          </Button>
        </div>
      )}

      {status === 'ready' && items.length === 0 && (
        <p className="mt-2 rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
          Chưa có lời mời nào đang chờ.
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
                    {formatTime(invitation.createdAt)}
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
                    aria-label={`Xem lời mời gửi tới ${name}`}
                  >
                    <Link to={`/groups/invitations/${id}`}>Xem</Link>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11"
                    disabled={busyIds.includes(id) || !isValidId(id)}
                    aria-label={`Thu hồi lời mời gửi tới ${name}`}
                    onClick={() => void revoke({ ...invitation, id })}
                  >
                    <Undo2 aria-hidden="true" />
                    Thu hồi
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
