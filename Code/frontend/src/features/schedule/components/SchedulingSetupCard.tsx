import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { AlertTriangle, CalendarCheck } from 'lucide-react'
import { listAvailabilityRules, listFixedEvents } from '@/features/availability/api/availabilityApi'
import { getToken, subscribeToken } from '@/lib/auth-token'
import { setupStatus, type SchedulingSetup } from '../schedulingSetup'

const linkClass =
  'rounded-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

/**
 * What Generate needs (UI/UX audit Phase 3, 3.1): active availability rules and fixed events, with links to
 * where they are managed. Loaded once per account; hidden while loading and when a request fails.
 */
export function SchedulingSetupCard() {
  const { t } = useTranslation()
  const token = useSyncExternalStore(subscribeToken, getToken, getToken)
  const [loaded, setLoaded] = useState<{ token: string; setup: SchedulingSetup | null } | null>(
    null,
  )

  useEffect(() => {
    if (token === null) return
    let active = true
    Promise.all([listAvailabilityRules(), listFixedEvents()])
      .then(([rules, events]) => {
        if (active && getToken() === token) setLoaded({ token, setup: setupStatus(rules, events) })
      })
      .catch(() => {
        if (active && getToken() === token) setLoaded({ token, setup: null })
      })
    return () => {
      active = false
    }
  }, [token])

  // A result of another account is never shown.
  const setup = loaded !== null && loaded.token === token ? loaded.setup : null
  if (setup === null) return null

  if (setup.needsRules) {
    return (
      <div
        role="status"
        className="flex items-start gap-2.5 rounded-xl border border-warning-border bg-warning-soft p-4 text-sm text-warning-soft-foreground"
      >
        <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="space-y-1">
          <p className="font-semibold">{t('schedulingSetup.canQuyTacRanh')}</p>
          <p>{t('schedulingSetup.canQuyTacRanhMoTa')}</p>
          <Link to="/settings#availability" className={linkClass}>
            {t('schedulingSetup.themQuyTacRanh')}
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">
      <span className="flex items-center gap-2 text-foreground">
        <CalendarCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-success" />
        {t('schedulingSetup.tomTat', {
          rules: setup.activeRules,
          events: setup.fixedEvents,
        })}
      </span>
      <Link to="/settings#availability" className={linkClass}>
        {t('schedulingSetup.quanLyQuyTac')}
      </Link>
      <Link to="/events" className={linkClass}>
        {t('schedulingSetup.quanLySuKien')}
      </Link>
    </div>
  )
}
