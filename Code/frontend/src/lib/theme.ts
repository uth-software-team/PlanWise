import { useSyncExternalStore } from 'react'

// Appearance preference (UI-01): light, dark, or follow the OS. Stored per browser in localStorage.
// Every storage access is wrapped: storage can be missing or throw (private mode, blocked site data);
// then the app follows the OS and simply does not remember the choice.
// index.html has a small inline copy of resolveTheme/applyTheme that runs before the first paint (no flash);
// keep both in sync (checked by `npm run check:theme`, TH8).

export type ThemePreference = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'planwise.theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

type Listener = () => void
const listeners = new Set<Listener>()

let preference: ThemePreference = 'system'
let started = false

function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system'
}

function readStoredPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isThemePreference(stored) ? stored : 'system'
  } catch {
    return 'system'
  }
}

function darkQuery(): MediaQueryList | null {
  try {
    return typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null
  } catch {
    return null
  }
}

export function resolveTheme(pref: ThemePreference, systemDark: boolean): ResolvedTheme {
  if (pref === 'system') return systemDark ? 'dark' : 'light'
  return pref
}

function applyTheme(): void {
  const resolved = resolveTheme(preference, darkQuery()?.matches ?? false)
  const root = document.documentElement
  root.classList.toggle('dark', resolved === 'dark')
  root.style.colorScheme = resolved
}

function notify(): void {
  listeners.forEach((listener) => listener())
}

function onStorage(event: StorageEvent): void {
  // key === null: the whole storage was cleared in another tab.
  if (event.key !== THEME_STORAGE_KEY && event.key !== null) return
  preference = readStoredPreference()
  applyTheme()
  notify()
}

function onSystemChange(): void {
  if (preference !== 'system') return
  applyTheme()
  notify()
}

/** Reads the stored preference, applies it, and follows other tabs and OS changes. Call once at startup. */
export function initTheme(): void {
  if (started) return
  started = true
  preference = readStoredPreference()
  applyTheme()
  window.addEventListener('storage', onStorage)
  darkQuery()?.addEventListener('change', onSystemChange)
}

export function getThemePreference(): ThemePreference {
  return preference
}

export function getResolvedTheme(): ResolvedTheme {
  return resolveTheme(preference, darkQuery()?.matches ?? false)
}

export function setThemePreference(next: ThemePreference): void {
  preference = next
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next)
  } catch {
    // Storage unavailable: the choice applies to this page only.
  }
  applyTheme()
  notify()
}

export function subscribeTheme(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Current preference; re-renders on changes from this tab, other tabs, or the OS (for "system"). */
export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribeTheme, getThemePreference)
}
