import { LogOut, Monitor, Moon, Settings, Sun, User, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { signOut, useCurrentUser } from '@/features/auth/session'
import { setThemePreference, useThemePreference, type ThemePreference } from '@/lib/theme'

const THEME_OPTIONS: { value: ThemePreference; labelKey: string; icon: LucideIcon }[] = [
  { value: 'light', labelKey: 'userMenu.themeLight', icon: Sun },
  { value: 'dark', labelKey: 'userMenu.themeDark', icon: Moon },
  { value: 'system', labelKey: 'userMenu.themeSystem', icon: Monitor },
]

function isThemePreference(value: string): value is ThemePreference {
  return THEME_OPTIONS.some((option) => option.value === value)
}

/** Up to two initials of the full name, e.g. "Nguyễn Minh Anh" → "NA". */
function initialsOf(fullName: string | undefined): string {
  const words = (fullName ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ''
  const first = words[0].charAt(0)
  const last = words.length > 1 ? words[words.length - 1].charAt(0) : ''
  return `${first}${last}`.toUpperCase()
}

/** Account menu: name and email of the current user (FE-AU), theme switcher, settings link and logout. */
export function UserMenu() {
  const { t } = useTranslation()
  const current = useCurrentUser()
  const user = current.status === 'ready' ? current.user : undefined
  const initials = initialsOf(user?.fullName)
  const theme = useThemePreference()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={
          user?.fullName
            ? t('userMenu.openMenuFor', { name: user.fullName })
            : t('userMenu.openMenu')
        }
        className="flex size-11 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
      >
        <Avatar className="size-9 ring-1 ring-border">
          <AvatarFallback className="bg-accent text-sm font-semibold text-accent-foreground">
            {initials || <User aria-hidden="true" className="size-4" />}
          </AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 rounded-2xl p-1.5">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          {user ? (
            <>
              <span className="truncate font-semibold">{user.fullName}</span>
              <span className="truncate text-xs font-normal text-muted-foreground">
                {user.email}
              </span>
            </>
          ) : (
            t('userMenu.account')
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          {t('userMenu.theme')}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(value) => {
            if (isThemePreference(value)) setThemePreference(value)
          }}
        >
          {THEME_OPTIONS.map(({ value, labelKey, icon: Icon }) => (
            <DropdownMenuRadioItem key={value} value={value} className="rounded-lg">
              <Icon aria-hidden="true" className="text-muted-foreground" />
              {t(labelKey)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="rounded-lg">
          <Link to="/settings">
            <Settings aria-hidden="true" />
            {t('userMenu.settings')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={signOut} className="rounded-lg">
          <LogOut aria-hidden="true" />
          {t('userMenu.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
