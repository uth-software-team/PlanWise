import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router-dom'

import { MAIN_NAV, SECONDARY_NAV, type NavItem } from '@/app/nav'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'

const NAV_KEY_BY_PATH: Record<string, string> = {
  '/overview': 'nav.overview',
  '/tasks': 'nav.tasks',
  '/schedule': 'nav.schedule',
  '/groups': 'nav.groups',
  '/ai': 'nav.ai',
  '/notifications': 'nav.notifications',
  '/settings': 'nav.settings',
}

type SidebarNavProps = {
  /** Called after a link is chosen, e.g. to close the mobile sheet. */
  onNavigate?: () => void
}

function NavItemLink({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const { t } = useTranslation()
  const Icon = item.icon
  const label = t(NAV_KEY_BY_PATH[item.path] ?? item.label, { defaultValue: item.label })

  return (
    <NavLink
      to={item.path}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm transition-colors duration-150',
          'outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
          isActive
            ? 'bg-accent font-semibold text-accent-foreground shadow-2xs'
            : 'font-medium text-muted-foreground hover:bg-secondary hover:text-foreground',
        )
      }
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      <span>{label}</span>
    </NavLink>
  )
}

/** Sidebar links shared by the desktop sidebar and the mobile sheet. */
export function SidebarNav({ onNavigate }: SidebarNavProps) {
  const { t } = useTranslation()

  return (
    <nav aria-label={t('common.mainNav')} className="flex flex-1 flex-col">
      <p className="px-3 pb-2 text-xs font-semibold tracking-widest text-muted-foreground uppercase">
        {t('common.workspace')}
      </p>
      <ul className="flex flex-col gap-1">
        {MAIN_NAV.map((item) => (
          <li key={item.path}>
            <NavItemLink item={item} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
      <div className="mt-auto space-y-4 pt-4">
        <div className="px-1 sm:hidden">
          <LanguageSwitcher variant="header" className="w-full justify-center" />
        </div>
        <Separator />
        <ul className="flex flex-col gap-1">
          {SECONDARY_NAV.map((item) => (
            <li key={item.path}>
              <NavItemLink item={item} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      </div>
    </nav>
  )
}
