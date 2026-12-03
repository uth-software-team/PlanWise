import { Link } from 'react-router-dom'
import { CalendarCheck2, ChevronRight } from 'lucide-react'

import { AvailabilityRulesSection } from './AvailabilityRulesSection'

export function AvailabilitySettingsPanel() {
  return (
    <section
      id="availability"
      aria-label="Thời gian rảnh và liên kết sự kiện"
      className="mt-8 space-y-6"
    >
      <AvailabilityRulesSection />

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-5 shadow-xs">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <CalendarCheck2 aria-hidden="true" className="h-4 w-4 text-primary" />
            Sự kiện cá nhân &amp; lịch lặp
          </h2>
          <p className="text-sm text-muted-foreground">
            Tạo và quản lý sự kiện cá nhân, lịch lặp tùy chỉnh và lời mời sự kiện nhóm tại trang Sự
            kiện.
          </p>
        </div>
        <Link
          to="/events"
          className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Mở trang Sự kiện
          <ChevronRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </div>
    </section>
  )
}
