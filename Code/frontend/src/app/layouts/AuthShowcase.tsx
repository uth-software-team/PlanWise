import { CalendarDays, ListTodo, Sparkles } from 'lucide-react'

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const

const FEATURES = [
  { icon: ListTodo, label: 'Quản lý công việc' },
  { icon: CalendarDays, label: 'Lịch trình thông minh' },
  { icon: Sparkles, label: 'Trợ lý AI' },
] as const

/** 4 weeks (Monday first) with today's week as the third row, like the team design. */
function previewDays(today: Date): Date[] {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const sinceMonday = (start.getDay() + 6) % 7
  start.setDate(start.getDate() - sinceMonday - 14)
  return Array.from({ length: 28 }, (_, index) => {
    const day = new Date(start)
    day.setDate(start.getDate() + index)
    return day
  })
}

/** Decorative preview on the auth panel (team design 02.59.59): a month card and three feature chips. */
export function AuthShowcase() {
  const today = new Date()
  const days = previewDays(today)

  return (
    <div aria-hidden="true" className="mt-10 max-w-md">
      <div className="rounded-2xl border border-white/25 bg-white/10 p-6 shadow-lg backdrop-blur-sm">
        <div className="flex items-center justify-between">
          <p className="font-semibold">Lịch trình của bạn</p>
          <span className="inline-flex size-9 items-center justify-center rounded-lg border border-white/25 bg-white/10">
            <Sparkles className="size-4" />
          </span>
        </div>
        <div className="mt-5 grid grid-cols-7 gap-y-2 text-center text-sm">
          {WEEKDAYS.map((weekday) => (
            <span key={weekday} className="text-xs text-white/85">
              {weekday}
            </span>
          ))}
          {days.map((day) => {
            const isToday = day.toDateString() === today.toDateString()
            return (
              <span
                key={day.toISOString()}
                className={
                  isToday
                    ? 'mx-auto rounded-lg bg-white px-3 py-1 font-semibold text-brand-surface-via shadow-sm'
                    : 'py-1 text-white/90'
                }
              >
                {day.getDate()}
              </span>
            )
          })}
        </div>
        <div className="mt-5 grid grid-cols-3 gap-2">
          <span className="h-1 rounded-full bg-white" />
          <span className="h-1 rounded-full bg-white/30" />
          <span className="h-1 rounded-full bg-white/30" />
        </div>
      </div>
      <ul className="mt-5 flex flex-wrap gap-3">
        {FEATURES.map(({ icon: Icon, label }) => (
          <li
            key={label}
            className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/5 px-4 py-2 text-sm text-white/90"
          >
            <Icon className="size-4" />
            {label}
          </li>
        ))}
      </ul>
    </div>
  )
}
