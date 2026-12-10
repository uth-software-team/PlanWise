import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { FormAlert } from '@/features/auth/components/FormField'

import type { GroupDetail } from '../api/groupsApi'
import { leaveErrorOf } from '../errors'
import { leaveGroup } from '../groupDetailStore'
import { leaveVariantOf, successorNameOf } from '../labels'
import { GroupDialog } from './GroupDialog'

type LeaveGroupDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The group as currently loaded; the variant follows it, so a reload after STALE_VERSION updates the text. */
  group: GroupDetail
  myUserId: number
  busy: boolean
}

/**
 * "Rời nhóm" (D16), four variants computed from the loaded group:
 * - MEMBER: leaves without a successor.
 * - LEADER with `successorUserId`: names the successor and sends it as `expectedSuccessorUserId`.
 * - LEADER who is the only ACTIVE member (audit TGE-03): warns that the group is left with nobody (pending
 *   invitations revoked, open group events cancelled) and leaves without a successor.
 * - LEADER without a successor while other members remain (inactive accounts): no confirm button.
 * On STALE_VERSION or DATA_CONFLICT the group is reloaded and the dialog stays open with the new variant.
 */
export function LeaveGroupDialog({
  open,
  onOpenChange,
  group,
  myUserId,
  busy,
}: LeaveGroupDialogProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)

  const successorId = group.successorUserId ?? undefined
  const variant = leaveVariantOf(group, myUserId)

  function handleOpenChange(next: boolean) {
    if (!next) setError(null)
    onOpenChange(next)
  }

  async function confirm() {
    setError(null)
    const expected = variant === 'leader' ? successorId : undefined
    const result = await leaveGroup(myUserId, expected, () => navigate('/groups'))
    if (result.status === 'error') setError(leaveErrorOf(result.error))
  }

  return (
    <GroupDialog open={open} onOpenChange={handleOpenChange} title={t('leaveGroupDialog.roiNhom')}>
      <div className="space-y-4">
        {variant === 'member' && (
          <p className="text-sm text-foreground">
            {t('leaveGroupDialog.banSeKhongConXem', { groupGroupName: group.groupName })}
          </p>
        )}
        {variant === 'leader' && (
          <p className="text-sm text-foreground">
            {t('leaveGroupDialog.banDangLaTruongNhom')}{' '}
            <strong className="font-semibold">{successorNameOf(group)}</strong>{' '}
            {t('leaveGroupDialog.seTroThanhTruong')}
          </p>
        )}
        {variant === 'leader-last' && (
          <p className="text-sm text-foreground">
            {t('leaveGroupDialog.banLaThanhVienDuyNhat', { groupGroupName: group.groupName })}
          </p>
        )}
        {variant === 'leader-alone' && (
          <p className="text-sm text-foreground">{t('leaveGroupDialog.banLaTruongNhomVa')}</p>
        )}
        <FormAlert message={error} />
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => handleOpenChange(false)}
          >
            {variant === 'leader-alone' ? t('leaveGroupDialog.dong') : t('leaveGroupDialog.huy')}
          </Button>
          {variant !== 'leader-alone' && (
            <Button
              type="button"
              variant="destructive"
              className="h-11 focus-visible:ring-ring"
              disabled={busy}
              onClick={() => void confirm()}
            >
              {busy ? t('leaveGroupDialog.dangXuLy') : t('leaveGroupDialog.roiNhom')}
            </Button>
          )}
        </div>
      </div>
    </GroupDialog>
  )
}
