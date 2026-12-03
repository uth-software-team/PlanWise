import { useEffect } from 'react'
import { Bell } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { startNotifications, useNotifications } from '../notificationStore'

const MAX_SHOWN = 99

/**
 * Bell in the signed-in header: links to `/notifications` and shows the server's unread count. Mounting it starts
 * the notification store for the stored token; the store drops the previous account's data on a token change.
 */
export function NotificationBell() {
  const { t } = useTranslation()
  const { unread } = useNotifications()

  useEffect(() => startNotifications(), [])

  const label =
    unread === null
      ? t('notificationsBell.label')
      : unread === 0
        ? t('notificationsBell.noneUnread')
        : t('notificationsBell.unreadCount', { count: unread })

  return (
    <Link
      to="/notifications"
      aria-label={label}
      className="relative inline-flex size-11 items-center justify-center rounded-full text-foreground transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      <Bell aria-hidden="true" className="size-5" />
      {unread !== null && unread > 0 && (
        <span
          aria-hidden="true"
          data-testid="notification-badge"
          className="absolute top-1 right-1 min-w-5 rounded-full bg-primary px-1.5 text-center text-xs leading-5 font-semibold text-primary-foreground shadow-2xs"
        >
          {unread > MAX_SHOWN ? `${MAX_SHOWN}+` : unread}
        </span>
      )}
    </Link>
  )
}
