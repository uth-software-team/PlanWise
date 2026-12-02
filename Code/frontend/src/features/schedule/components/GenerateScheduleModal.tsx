import { useId, useState, type FormEvent } from 'react'
import { Sparkles, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { toZonedLocalInput } from '@/lib/zoned-time'
import { defaultGenerateWindow, resolveFormInput, type FormInput } from '../calendarTime'
import type { GenerateScheduleRequest } from '../types'

interface GenerateScheduleModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  isSubmitting: boolean
  errorMessage: string | null
  /** The account's IANA zone: the window is read and shown in it, never in the browser zone. */
  timeZone: string
  focusFallback?: () => HTMLElement | null
  onSubmit: (req: GenerateScheduleRequest) => Promise<void>
}

function fieldProblem(input: FormInput, label: string): string | null {
  if (input.kind === 'missing') {
    return `${label}: giờ này không tồn tại ở múi giờ tài khoản do đổi giờ (DST). Hãy chọn giờ khác.`
  }
  if (input.kind === 'invalid') return `${label}: giờ nhập không hợp lệ.`
  return null
}

function RepeatedNote({ input }: { input: FormInput }) {
  if (input.kind !== 'repeated') return null
  return (
    <p className="mt-1 text-xs text-warning-soft-foreground">
      Giờ này xuất hiện hai lần do đổi giờ; đang dùng lần đầu ({input.offsets[0]}).
    </p>
  )
}

export function GenerateScheduleModal({
  open,
  onOpenChange,
  isSubmitting,
  errorMessage,
  timeZone,
  focusFallback,
  onSubmit,
}: GenerateScheduleModalProps) {
  // Defaults are instants (next full local hour, then 7 civil days later); a field left unchanged sends its instant.
  const [defaults] = useState(() => defaultGenerateWindow(Date.now(), timeZone))
  const [windowStart, setWindowStart] = useState<string>(() =>
    toZonedLocalInput(defaults.startIso, timeZone),
  )
  const [windowEnd, setWindowEnd] = useState<string>(() =>
    toZonedLocalInput(defaults.endIso, timeZone),
  )
  const [taskFilterRaw, setTaskFilterRaw] = useState<string>('')
  const [localError, setLocalError] = useState<string | null>(null)

  const startId = useId()
  const endId = useId()
  const taskFilterId = useId()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (isSubmitting) return
    setLocalError(null)

    const start = resolveFormInput(windowStart, defaults.startIso, timeZone)
    const end = resolveFormInput(windowEnd, defaults.endIso, timeZone)
    const problem =
      fieldProblem(start, 'Thời điểm bắt đầu') ?? fieldProblem(end, 'Thời điểm kết thúc')
    if (problem || !('iso' in start) || !('iso' in end)) {
      setLocalError(problem ?? 'Giờ nhập không hợp lệ.')
      return
    }
    const startIso = start.iso
    const endIso = end.iso

    if (Date.parse(startIso) >= Date.parse(endIso)) {
      setLocalError('Thời điểm kết thúc phải sau thời điểm bắt đầu.')
      return
    }

    const parsedIds = taskFilterRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0)

    await onSubmit({
      windowStart: startIso,
      windowEnd: endIso,
      includeTaskIds: parsedIds.length > 0 ? parsedIds : undefined,
    })
  }

  return (
    <GroupDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isSubmitting) return
        onOpenChange(nextOpen)
      }}
      title="Lập lịch thông minh"
      description="Tự động xếp các công việc đủ điều kiện vào khung giờ rảnh, tôn trọng sự kiện cố định và hạn chót."
      focusFallback={focusFallback}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {(localError || errorMessage) && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground"
          >
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div>{localError ?? errorMessage}</div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <label
              htmlFor={startId}
              className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Thời điểm bắt đầu
            </label>
            <input
              id={startId}
              type="datetime-local"
              required
              value={windowStart}
              onChange={(e) => setWindowStart(e.target.value)}
              className="mt-1.5 w-full min-w-0 rounded-lg border border-muted-foreground/70 bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <RepeatedNote input={resolveFormInput(windowStart, defaults.startIso, timeZone)} />
          </div>

          <div className="min-w-0">
            <label
              htmlFor={endId}
              className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Thời điểm kết thúc
            </label>
            <input
              id={endId}
              type="datetime-local"
              required
              value={windowEnd}
              onChange={(e) => setWindowEnd(e.target.value)}
              className="mt-1.5 w-full min-w-0 rounded-lg border border-muted-foreground/70 bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <RepeatedNote input={resolveFormInput(windowEnd, defaults.endIso, timeZone)} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Múi giờ tài khoản: {timeZone}</p>

        <div>
          <label
            htmlFor={taskFilterId}
            className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground"
          >
            ID công việc cụ thể (tuỳ chọn)
          </label>
          <input
            id={taskFilterId}
            type="text"
            placeholder="Ví dụ: 12, 15, 20 (để trống để xếp tất cả công việc đủ điều kiện)"
            value={taskFilterRaw}
            onChange={(e) => setTaskFilterRaw(e.target.value)}
            className="mt-1.5 w-full min-w-0 rounded-lg border border-muted-foreground/70 bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSubmitting}
          >
            Huỷ
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            <Sparkles aria-hidden="true" className="h-4 w-4" />
            {isSubmitting ? 'Đang tạo lịch…' : 'Tạo lịch thông minh'}
          </Button>
        </div>
      </form>
    </GroupDialog>
  )
}
