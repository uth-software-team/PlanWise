import { Check, ChevronLeft, ChevronRight, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const WEEKDAYS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const
const WEEKDAYS_EN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const
const DAYS = Array.from({ length: 28 }, (_, i) => i + 1)

/**
 * Decorative scheduling scene inspired by the login reference:
 * floating checklist pill, 28-day mini calendar card with highlighted day 16,
 * and subtle sparkle badges. Purely illustrative (`aria-hidden`).
 */
export function AuthShowcase() {
  const { i18n, t } = useTranslation()
  const weekdays = i18n.resolvedLanguage?.startsWith('en') ? WEEKDAYS_EN : WEEKDAYS_VI

  return (
    <div aria-hidden="true" className="relative max-w-md pt-6 pb-4 select-none">
      {/* Floating checklist pill at top-right */}
      <div className="mb-4 ml-auto flex w-56 items-center gap-3 rounded-2xl border border-border/70 bg-card/90 px-4 py-2.5 shadow-lg shadow-primary/10 backdrop-blur-md">
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check className="size-3.5" strokeWidth={2.5} />
        </span>
        <span className="text-sm font-semibold text-foreground">{t('auth.showcaseChecklist')}</span>
      </div>

      {/* Main mini calendar card */}
      <div className="relative rounded-3xl border border-border/70 bg-card/95 p-6 shadow-2xl shadow-primary/12 backdrop-blur-md">
        {/* Decorative floating badges */}
        <span className="absolute -top-4 -left-4 inline-flex size-10 items-center justify-center rounded-2xl border border-border/70 bg-card shadow-md">
          <Check className="size-5 text-primary" strokeWidth={2.5} />
        </span>
        <span className="absolute top-1/2 -right-4 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-2xl border border-border/70 bg-card shadow-md">
          <Sparkles className="size-5 text-brand-violet" />
        </span>

        <div className="flex items-center justify-between">
          <p className="text-sm font-bold text-foreground">{t('auth.showcaseTitle')}</p>
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <ChevronLeft className="size-4" />
            <ChevronRight className="size-4" />
          </span>
        </div>

        <div className="mt-4 grid grid-cols-7 gap-y-2 text-center text-xs">
          {weekdays.map((weekday) => (
            <span key={weekday} className="font-semibold text-muted-foreground">
              {weekday}
            </span>
          ))}
          {DAYS.map((day) => {
            const isHighlighted = day === 16
            return (
              <span
                key={day}
                className={
                  isHighlighted
                    ? 'mx-auto inline-flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-brand-indigo to-brand-violet font-bold text-white shadow-sm shadow-primary/30'
                    : 'inline-flex h-8 items-center justify-center font-medium text-foreground/85'
                }
              >
                {day}
              </span>
            )
          })}
        </div>
      </div>

      {/* Decorative bottom indicator pill */}
      <div className="mt-4 ml-10 inline-flex items-center gap-2 rounded-full border border-border/70 bg-card/90 px-3.5 py-2 shadow-md">
        <span className="size-2.5 rounded-full bg-success" />
        <span className="size-2.5 rounded-full bg-primary" />
        <span className="size-2.5 rounded-full bg-muted-foreground/30" />
      </div>
    </div>
  )
}
