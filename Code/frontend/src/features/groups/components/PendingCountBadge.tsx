import { useTranslation } from 'react-i18next'

/**
 * Number of items waiting for the user's answer, next to a link (UI/UX audit Phase 3, 3.2). Hidden when the count
 * is unknown or 0. The digits are decorative; screen readers get the full sentence.
 */
export function PendingCountBadge({ count }: { count: number | null }) {
  const { t } = useTranslation()
  if (count === null || count <= 0) return null
  return (
    <>
      <span
        aria-hidden="true"
        className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground"
      >
        {count > 99 ? '99+' : count}
      </span>
      <span className="sr-only">{t('pendingCounts.dangCho', { count })}</span>
    </>
  )
}
