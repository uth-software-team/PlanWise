import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { AlertTriangle, CalendarCheck, Clock } from 'lucide-react'
import { listAvailabilityRules, listFixedEvents } from '@/features/availability/api/availabilityApi'
import { useCurrentUser } from '@/features/auth/session'
import { getToken, subscribeToken } from '@/lib/auth-token'
import { setupStatus } from '../schedulingSetup'

const linkClass =
  'rounded-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

/**
 * What Generate needs (UI/UX audit Phase 3, 3.1): active availability rules and fixed events, with links to
 * where they are managed. Loaded once per account; hidden while loading and when a request fails.
 * SCH-PW-UI: also shows the profile's planning window (hidden until the profile is ready or when it is unreadable)
 * and warns when active rules lie partly or fully outside it, since Generate only uses availability ∩ window.
 */
export function SchedulingSetupCard() {
  const { t } = useTranslation()
  const token = useSyncExternalStore(subscribeToken, getToken, getToken)
  const current = useCurrentUser()
  const [loaded, setLoaded] = useState<{ token: string; rules: unknown; events: unknown } | null>(
    null,
  )

  useEffect(() => {
    if (token === null) return
    let active = true
    Promise.all([listAvailabilityRules(), listFixedEvents()])
      .then(([rules, events]) => {
        if (active && getToken() === token) setLoaded({ token, rules, events })
      })
      .catch(() => {
        if (active && getToken() === token) setLoaded({ token, rules: null, events: null })
      })
    return () => {
      active = false
    }
  }, [token])

  // A result of another account is never shown.
  // The window is read on every render, so a profile that loads later (or is edited) is picked up.
  const setup =
    loaded !== null && loaded.token === token
      ? setupStatus(loaded.rules, loaded.events, current.status === 'ready' ? current.user : null)
      : null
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
    <div className="space-y-2">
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
        {setup.window !== null && (
          <span className="flex items-center gap-2">
            <Clock aria-hidden="true" className="h-4 w-4 shrink-0" />
            {t('schedulingSetup.khungGio', { start: setup.window.start, end: setup.window.end })}
            <Link to="/settings" className={linkClass}>
              {t('schedulingSetup.doiKhungGio')}
            </Link>
          </span>
        )}
      </div>
      {setup.window !== null && setup.rulesOutside > 0 && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-warning-border bg-warning-soft p-4 text-sm text-warning-soft-foreground"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1">
            <p>
              {t('schedulingSetup.ngoaiKhungGio', {
                count: setup.rulesOutside,
                start: setup.window.start,
                end: setup.window.end,
              })}
            </p>
            {setup.rulesUnused > 0 && (
              <p>{t('schedulingSetup.khongDuocDung', { count: setup.rulesUnused })}</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
