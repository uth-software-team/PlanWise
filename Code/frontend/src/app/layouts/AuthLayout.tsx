import { Sparkles } from 'lucide-react'
import { Outlet } from 'react-router-dom'

import { AuthShowcase } from '@/app/layouts/AuthShowcase'
import { BrandMark } from '@/app/layouts/BrandMark'

/** Split layout for /login, /register, /forgot-password and /reset-password, following the team design (02.59.59, 03.03.25). */
export function AuthLayout() {
  return (
    <div className="grid min-h-svh bg-card lg:grid-cols-2">
      <aside className="relative hidden flex-col justify-between gap-10 overflow-hidden bg-gradient-to-br from-brand-surface-from via-brand-surface-via to-brand-surface-to p-12 text-white lg:flex xl:px-20">
        {/* Soft glow and rings echoing the logo's sparkle; decorative only. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 size-80 rounded-full bg-white/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-24 -right-40 size-112 rounded-full border border-white/10"
        />
        <BrandMark inverted tagline size="lg" />
        <div className="relative">
          <p className="flex items-center gap-2 text-sm font-semibold tracking-widest text-white/85 uppercase">
            <Sparkles aria-hidden="true" className="size-4" />
            Lập kế hoạch có chủ đích
          </p>
          <p className="mt-5 max-w-xl text-5xl leading-tight font-medium tracking-tight">
            Lên kế hoạch thông minh. Làm chủ thời gian.
          </p>
          <p className="mt-5 max-w-lg text-lg leading-relaxed text-white/85">
            Một không gian giúp bạn sắp xếp công việc, xây dựng lịch trình và dành sự tập trung cho
            điều quan trọng.
          </p>
          <AuthShowcase />
        </div>
        <p className="relative text-sm text-white/85">Kế hoạch rõ ràng, mỗi ngày chủ động hơn.</p>
      </aside>
      <div className="flex min-h-svh flex-col">
        <main className="flex flex-1 items-center justify-center px-4 py-12">
          <div className="w-full max-w-md">
            <div className="mb-10 lg:hidden">
              <BrandMark tagline size="lg" />
            </div>
            <Outlet />
          </div>
        </main>
        <footer className="px-6 pb-6 text-sm text-muted-foreground">
          © {new Date().getFullYear()} PlanWise
        </footer>
      </div>
    </div>
  )
}
