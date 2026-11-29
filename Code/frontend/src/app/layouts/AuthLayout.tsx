import { Outlet } from 'react-router-dom'

import { BrandMark } from '@/app/layouts/BrandMark'

/** Split layout for /login and /register, following the team design. */
export function AuthLayout() {
  return (
    <div className="grid min-h-svh bg-card lg:grid-cols-2">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-brand-surface-from via-brand-surface-via to-brand-surface-to p-12 text-white lg:flex">
        {/* Soft glow echoing the logo's sparkle; decorative only. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 size-80 rounded-full bg-white/10 blur-3xl"
        />
        <BrandMark inverted tagline size="lg" />
        <div>
          <p className="text-sm font-semibold tracking-widest text-white/85 uppercase">
            Lập kế hoạch có chủ đích
          </p>
          <p className="mt-4 text-4xl leading-tight font-semibold">
            Lên kế hoạch thông minh. Làm chủ thời gian.
          </p>
        </div>
        <p className="text-sm text-white/85">Kế hoạch rõ ràng, mỗi ngày chủ động hơn.</p>
      </aside>
      <main className="flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          <div className="mb-10 lg:hidden">
            <BrandMark tagline size="lg" />
          </div>
          <Outlet />
        </div>
      </main>
    </div>
  )
}
