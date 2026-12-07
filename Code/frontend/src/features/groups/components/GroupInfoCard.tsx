import { useTranslation } from 'react-i18next'
import type { GroupDetail } from '../api/groupsApi'
import { memberName, roleLabel } from '../labels'
import { Initials } from './Initials'

/** Members shown as initials before "+N" (team design 03.09.34 shows a short avatar row). */
const AVATAR_LIMIT = 5

/** Group summary card under the page title (team design 03.09.34): tile, name, my role, description, members. */
export function GroupInfoCard({ group, myRole }: { group: GroupDetail; myRole?: string }) {
  const { t } = useTranslation()
  const members = group.members ?? []
  const shown = members.slice(0, AVATAR_LIMIT)
  const hidden = members.length - shown.length

  return (
    <div className="mt-8 flex flex-wrap items-center gap-5 rounded-xl border border-border bg-card p-6 shadow-xs">
      <Initials
        name={group.groupName}
        className="size-16 rounded-2xl bg-primary text-xl text-primary-foreground"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate text-xl font-medium text-foreground">{group.groupName}</p>
          {myRole && (
            <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
              {roleLabel(myRole)}
            </span>
          )}
        </div>
        {group.description && (
          <p className="mt-1 text-sm text-muted-foreground">{group.description}</p>
        )}
        <div className="mt-3 flex items-center gap-3">
          <span aria-hidden="true" className="flex -space-x-2">
            {shown.map((member) => (
              <Initials
                key={member.userId}
                name={memberName(member)}
                className="size-8 rounded-full bg-accent text-xs text-accent-foreground ring-2 ring-card"
              />
            ))}
            {hidden > 0 && (
              <span className="inline-flex size-8 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground ring-2 ring-card">
                +{hidden}
              </span>
            )}
          </span>
          <span className="text-sm text-muted-foreground">
            {t('groupInfoCard.membersThanhVien', { members: members.length })}
          </span>
        </div>
      </div>
    </div>
  )
}
