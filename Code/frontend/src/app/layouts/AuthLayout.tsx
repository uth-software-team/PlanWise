import { useTranslation } from 'react-i18next'
import { Outlet } from 'react-router-dom'

import { AuthShowcase } from '@/app/layouts/AuthShowcase'
import { BrandMark } from '@/app/layouts/BrandMark'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'

/**
 * Auth shell modeled directly after the login reference:
 * soft lavender/white ambient glow, decorative scheduling illustration + headline on the left,
 * frosted glass card on the right, and bilingual vi/en footer.
 */
export function AuthLayout() {
  const { t } = useTranslation()

  return (
    <div className="relative flex min-h-svh flex-col overflow-hidden bg-background text-foreground">
      {/* Ambient radial glows echoing the reference visual language; decorative only. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 -left-24 size-[34rem] rounded-full bg-brand-blue/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/4 left-1/3 size-[30rem] rounded-full bg-brand-violet/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -bottom-32 size-[32rem] rounded-full bg-brand-indigo/15 blur-3xl"
      />

      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-6 pt-6 sm:px-10">
        <BrandMark tagline size="lg" />
      </header>

      <main className="relative z-10 mx-auto grid grid-cols-1 w-full max-w-6xl flex-1 items-center gap-10 px-6 py-8 sm:px-10 lg:grid-cols-[1.1fr_0.9fr] lg:gap-14">
        <section aria-hidden="true" className="hidden flex-col justify-center lg:flex">
          <AuthShowcase />
          <h2 className="mt-8 max-w-lg text-4xl leading-[1.2] font-bold tracking-tight text-foreground xl:text-[2.65rem]">
            {t('auth.heroTitlePrefix')}{' '}
            <span className="bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet bg-clip-text text-transparent">
              {t('auth.heroTitleAccent1')}
            </span>
            .
            <br />
            {t('auth.heroTitleMid')}{' '}
            <span className="bg-gradient-to-r from-brand-indigo to-brand-violet bg-clip-text text-transparent">
              {t('auth.heroTitleAccent2')}
            </span>
            .
          </h2>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
            {t('auth.heroSubtitle')}
          </p>
        </section>

        <div className="mx-auto w-full max-w-md">
          <div className="rounded-3xl border border-border/70 bg-card/85 p-7 shadow-xl shadow-primary/10 backdrop-blur-xl sm:p-9">
            <Outlet />
          </div>
        </div>
      </main>

      <footer className="relative z-10 mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-6 pb-6 text-xs text-muted-foreground sm:px-10">
        <LanguageSwitcher variant="footer" />
        <p>
          © {new Date().getFullYear()} {t('common.appName')}
        </p>
      </footer>
    </div>
  )
}
