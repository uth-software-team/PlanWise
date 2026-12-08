import i18n from 'i18next'
/** Vietnamese label of a group role (team design: "Trưởng nhóm" / "Thành viên"). */
export const ROLE_LABEL: Record<string, string> = {
  get LEADER() {
    return i18n.t('groupsLabels.leader')
  },
  get MEMBER() {
    return i18n.t('groupsLabels.member')
  },
}

export function roleLabel(role: string | undefined): string {
  return ROLE_LABEL[role ?? ''] ?? role ?? ''
}

/** Up to two initials of a name ("Đồ án Công nghệ" → "ĐC"); "?" when there is no name. */
export function initialsOf(name: string | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const letters = words.length === 1 ? [words[0]] : [words[0], words[words.length - 1]]
  return letters.map((word) => Array.from(word)[0].toUpperCase()).join('')
}

type MemberLike = { userId?: number; fullName?: string; email?: string }

/** Display name of a member: full name, else email, else a neutral fallback. */
export function memberName(
  member: MemberLike | undefined,
  fallback = i18n.t('labels.thanhVien'),
): string {
  return member?.fullName || member?.email || fallback
}

/**
 * Name of the member who becomes LEADER when the LEADER leaves (`GroupResponse.successorUserId`, D16).
 * "một thành viên khác" when the id is missing from `members` or the member has no name and no email.
 */
export function successorNameOf(group: {
  successorUserId?: number | null
  members?: MemberLike[]
}): string {
  const member = (group.members ?? []).find((m) => m.userId === group.successorUserId)
  return memberName(member, i18n.t('labels.motThanhVienKhac'))
}

export type LeaveVariant = 'member' | 'leader' | 'leader-last' | 'leader-alone'

/**
 * Which "Rời nhóm" dialog the caller gets (D16, audit TGE-03), from the loaded group only (never computed
 * successors): MEMBER; LEADER with `successorUserId`; LEADER who is the only ACTIVE member (can leave, the group
 * is left with nobody); LEADER without a successor while other members remain (cannot leave).
 */
export function leaveVariantOf(
  group: { successorUserId?: number | null; members?: { userId?: number; role?: string }[] },
  myUserId: number,
): LeaveVariant {
  const members = group.members ?? []
  if (members.find((member) => member.userId === myUserId)?.role !== 'LEADER') return 'member'
  if (group.successorUserId !== undefined && group.successorUserId !== null) return 'leader'
  return members.length === 1 ? 'leader-last' : 'leader-alone'
}

/** Vietnamese label of a group invitation status (WP-2a). */
export const INVITATION_STATUS_LABEL: Record<string, string> = {
  get PENDING() {
    return i18n.t('labels.dangChoPhanHoi')
  },
  get ACCEPTED() {
    return i18n.t('labels.daChapNhan')
  },
  get DECLINED() {
    return i18n.t('labels.daTuChoi')
  },
  get REVOKED() {
    return i18n.t('labels.daThuHoi')
  },
}

export function invitationStatusLabel(status: string | undefined): string {
  return INVITATION_STATUS_LABEL[status ?? ''] ?? status ?? ''
}

/** Badge variant of an invitation status. */
export function invitationStatusVariant(
  status: string | undefined,
): 'proposed' | 'confirmed' | 'danger' | 'neutral' {
  switch (status) {
    case 'PENDING':
      return 'proposed'
    case 'ACCEPTED':
      return 'confirmed'
    case 'REVOKED':
      return 'danger'
    default:
      return 'neutral'
  }
}
