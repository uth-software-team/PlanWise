import i18n from 'i18next'
import {
  Bell,
  CalendarCheck2,
  CalendarDays,
  LayoutGrid,
  ListTodo,
  Settings,
  Sparkles,
  Users,
  type LucideIcon,
} from 'lucide-react'

export type NavItem = {
  path: string
  label: string
  icon: LucideIcon
  description: string
  /** false = route exists (protected placeholder) but is hidden from MVP navigation. */
  inNav: boolean
}

/** Default page after login (TV1 decision, FE-01). */
export const DEFAULT_APP_PATH = '/tasks'

/** All main app pages, in the order of the team design. Routes are built from this list. */
const MAIN_PAGES: NavItem[] = [
  {
    path: '/overview',
    get label() {
      return i18n.t('navItems.tongQuan')
    },
    icon: LayoutGrid,
    get description() {
      return i18n.t('navItems.tongQuanCongViecVa')
    },
    inNav: true,
  },
  {
    path: '/tasks',
    get label() {
      return i18n.t('navItems.congViec')
    },
    icon: ListTodo,
    get description() {
      return i18n.t('navItems.theoDoiTienDoVa')
    },
    inNav: true,
  },
  {
    path: '/schedule',
    get label() {
      return i18n.t('navItems.lichBieu')
    },
    icon: CalendarDays,
    get description() {
      return i18n.t('navItems.lichLamViecVaCac')
    },
    inNav: true,
  },
  {
    path: '/events',
    get label() {
      return i18n.t('navItems.suKien')
    },
    icon: CalendarCheck2,
    get description() {
      return i18n.t('navItems.suKienCaNhanLich')
    },
    inNav: true,
  },
  {
    path: '/groups',
    get label() {
      return i18n.t('navItems.nhom')
    },
    icon: Users,
    get description() {
      return i18n.t('navItems.nhomThanhVienVaCong')
    },
    inNav: true,
  },
  {
    path: '/ai',
    get label() {
      return i18n.t('navItems.troLyAi')
    },
    icon: Sparkles,
    get description() {
      return i18n.t('navItems.goiYTuAiDe')
    },
    inNav: true,
  },
  {
    path: '/notifications',
    get label() {
      return i18n.t('navItems.thongBao')
    },
    icon: Bell,
    get description() {
      return i18n.t('navItems.thongBaoVeCongViec')
    },
    inNav: false,
  },
]

/** Pages pinned to the bottom of the sidebar. */
const SECONDARY_PAGES: NavItem[] = [
  {
    path: '/settings',
    get label() {
      return i18n.t('navItems.caiDat')
    },
    icon: Settings,
    get description() {
      return i18n.t('navItems.hoSoVaThietLap')
    },
    inNav: true,
  },
]

/** Every app page, including ones hidden from navigation. Use this for routes and titles. */
export const APP_PAGES: NavItem[] = [...MAIN_PAGES, ...SECONDARY_PAGES]

/** Visible sidebar items (MVP): hidden pages keep their routes but get no link. */
export const MAIN_NAV: NavItem[] = MAIN_PAGES.filter((item) => item.inNav)
export const SECONDARY_NAV: NavItem[] = SECONDARY_PAGES.filter((item) => item.inNav)

export function findNavItem(pathname: string): NavItem | undefined {
  return APP_PAGES.find((item) => pathname === item.path || pathname.startsWith(`${item.path}/`))
}

/** Short menu/breadcrumb labels (`nav.*`); one map for the sidebar and the header (UI/UX audit Phase 3, 3.4). */
const NAV_KEY_BY_PATH: Record<string, string> = {
  '/overview': 'nav.overview',
  '/tasks': 'nav.tasks',
  '/schedule': 'nav.schedule',
  '/events': 'nav.events',
  '/groups': 'nav.groups',
  '/ai': 'nav.ai',
  '/notifications': 'nav.notifications',
  '/settings': 'nav.settings',
}

/** Label of a nav item in the current UI language (falls back to the item's own label). */
export function navLabel(item: NavItem): string {
  const key = NAV_KEY_BY_PATH[item.path]
  return key ? i18n.t(key, { defaultValue: item.label }) : item.label
}

/** First breadcrumb item: group pages are the collaboration space, everything else the personal one. */
export function breadcrumbRootKey(pathname: string): 'common.collabSpace' | 'common.personalSpace' {
  return pathname === '/groups' || pathname.startsWith('/groups/')
    ? 'common.collabSpace'
    : 'common.personalSpace'
}
