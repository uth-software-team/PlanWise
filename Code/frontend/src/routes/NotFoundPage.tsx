import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { DEFAULT_APP_PATH } from '@/app/nav'
import { BrandMark } from '@/app/layouts/BrandMark'
import { Button } from '@/components/ui/button'

export function NotFoundPage() {
  const { t } = useTranslation()

  return (
    <main className="relative flex min-h-svh flex-col items-center justify-center gap-4 overflow-hidden bg-background p-6 text-center">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 size-96 rounded-full bg-brand-violet/10 blur-3xl"
      />
      <BrandMark size="lg" />
      <p className="mt-4 text-sm font-bold tracking-widest text-primary uppercase">
        {t('common.notFoundCode')}
      </p>
      <h1 className="text-3xl font-bold tracking-tight text-foreground">
        {t('common.notFoundTitle')}
      </h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t('common.notFoundDesc')}</p>
      <Button
        asChild
        className="mt-2 h-11 rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet px-6 font-semibold text-white shadow-sm shadow-primary/20 hover:opacity-95"
      >
        <Link to={DEFAULT_APP_PATH}>{t('common.backToTasks')}</Link>
      </Button>
    </main>
  )
}
