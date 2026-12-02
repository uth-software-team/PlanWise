import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

type LanguageSwitcherProps = {
  variant?: 'footer' | 'header'
  className?: string
}

function VietnamFlag() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 16"
      className="h-3.5 w-5 shrink-0 rounded-[2px] shadow-2xs"
    >
      <rect width="24" height="16" fill="#da251d" />
      <polygon
        points="12,3.2 13.1,6.6 16.7,6.6 13.8,8.7 14.9,12.1 12,10 9.1,12.1 10.2,8.7 7.3,6.6 10.9,6.6"
        fill="#ffff00"
      />
    </svg>
  )
}

function UkFlag() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 16"
      className="h-3.5 w-5 shrink-0 rounded-[2px] shadow-2xs"
    >
      <rect width="24" height="16" fill="#012169" />
      <path d="M0,0 L24,16 M24,0 L0,16" stroke="#fff" strokeWidth="2.8" />
      <path d="M0,0 L24,16 M24,0 L0,16" stroke="#c8102e" strokeWidth="1.4" />
      <path d="M12,0 V16 M0,8 H24" stroke="#fff" strokeWidth="4.6" />
      <path d="M12,0 V16 M0,8 H24" stroke="#c8102e" strokeWidth="2.6" />
    </svg>
  )
}

const LANGUAGES = [
  { code: 'vi', label: 'Tiếng Việt', Flag: VietnamFlag },
  { code: 'en', label: 'English', Flag: UkFlag },
] as const

/** Bilingual language selector (Vietnamese / English) with country flags, instant switch without reload. */
export function LanguageSwitcher({ variant = 'header', className }: LanguageSwitcherProps) {
  const { i18n, t } = useTranslation()
  const active = i18n.resolvedLanguage?.startsWith('en') ? 'en' : 'vi'

  return (
    <div
      role="group"
      aria-label={t('common.languageLabel')}
      className={cn(
        'inline-flex items-center gap-1',
        variant === 'header' && 'rounded-full border border-border bg-background/80 p-1',
        className,
      )}
    >
      {LANGUAGES.map(({ code, label, Flag }) => {
        const selected = active === code
        return (
          <button
            key={code}
            type="button"
            aria-pressed={selected}
            onClick={() => void i18n.changeLanguage(code)}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring',
              variant === 'header'
                ? selected
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                : selected
                  ? 'bg-white/90 text-foreground shadow-xs ring-1 ring-border/80'
                  : 'text-muted-foreground hover:bg-white/60 hover:text-foreground',
            )}
          >
            <Flag />
            <span>{label}</span>
          </button>
        )
      })}
    </div>
  )
}
