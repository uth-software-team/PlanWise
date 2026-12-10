import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { useId, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Sparkles, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { toZonedLocalInput } from '@/lib/zoned-time'
import { defaultGenerateWindow, resolveFormInput, type FormInput } from '../calendarTime'
import type { GenerateScheduleRequest } from '../types'

interface GenerateScheduleModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  isSubmitting: boolean
  errorMessage: string | null
  /** The server refused with NO_AVAILABILITY_RULE: the error links to the availability rules (Phase 3, 3.1). */
  needsRules?: boolean
  /** The account's IANA zone: the window is read and shown in it, never in the browser zone. */
  timeZone: string
  focusFallback?: () => HTMLElement | null
  onSubmit: (req: GenerateScheduleRequest) => Promise<void>
}

function fieldProblem(input: FormInput, label: string): string | null {
  if (input.kind === 'missing') {
    return i18n.t('generateScheduleModal.labelGioNayKhongTon', { label })
  }
  if (input.kind === 'invalid')
    return i18n.t('generateScheduleModal.labelGioNhapKhongHop', { label })
  return null
}

function RepeatedNote({ input }: { input: FormInput }) {
  const { t } = useTranslation()
  if (input.kind !== 'repeated') return null
  return (
    <p className="mt-1 text-xs text-warning-soft-foreground">
      {t('generateScheduleModal.gioNayXuatHienHai', { inputOffsets: input.offsets[0] })}
    </p>
  )
}

export function GenerateScheduleModal({
  open,
  onOpenChange,
  isSubmitting,
  errorMessage,
  needsRules = false,
  timeZone,
  focusFallback,
  onSubmit,
}: GenerateScheduleModalProps) {
  const { t } = useTranslation()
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
      fieldProblem(start, t('generateScheduleModal.thoiDiemBatDau')) ??
      fieldProblem(end, t('generateScheduleModal.thoiDiemKetThuc'))
    if (problem || !('iso' in start) || !('iso' in end)) {
      setLocalError(problem ?? t('generateScheduleModal.gioNhapKhongHopLe'))
      return
    }
    const startIso = start.iso
    const endIso = end.iso

    if (Date.parse(startIso) >= Date.parse(endIso)) {
      setLocalError(t('generateScheduleModal.thoiDiemKetThucPhai'))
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
      title={t('generateScheduleModal.lapLichThongMinh')}
      description={t('generateScheduleModal.tuDongXepCacCong')}
      focusFallback={focusFallback}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {(localError || errorMessage) && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-destructive-border bg-destructive-soft p-3 text-sm text-destructive-soft-foreground"
          >
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div className="space-y-1">
              <p>{localError ?? errorMessage}</p>
              {!localError && needsRules && (
                <Link
                  to="/settings#availability"
                  className="rounded-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {t('schedulingSetup.themQuyTacRanh')}
                </Link>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <Label htmlFor={startId} className="text-xs font-medium">
              {t('generateScheduleModal.thoiDiemBatDau')}
            </Label>
            <Input
              id={startId}
              className="mt-1"
              type="datetime-local"
              required
              value={windowStart}
              onChange={(e) => setWindowStart(e.target.value)}
            />
            <RepeatedNote input={resolveFormInput(windowStart, defaults.startIso, timeZone)} />
          </div>

          <div className="min-w-0">
            <Label htmlFor={endId} className="text-xs font-medium">
              {t('generateScheduleModal.thoiDiemKetThuc')}
            </Label>
            <Input
              id={endId}
              className="mt-1"
              type="datetime-local"
              required
              value={windowEnd}
              onChange={(e) => setWindowEnd(e.target.value)}
            />
            <RepeatedNote input={resolveFormInput(windowEnd, defaults.endIso, timeZone)} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {t('generateScheduleModal.muiGioTaiKhoanTimezone', { timeZone })}
        </p>

        <div>
          <Label htmlFor={taskFilterId} className="text-xs font-medium">
            {t('generateScheduleModal.idCongViecCuThe')}
          </Label>
          <Input
            id={taskFilterId}
            className="mt-1"
            type="text"
            placeholder={t('generateScheduleModal.viDu121520')}
            value={taskFilterRaw}
            onChange={(e) => setTaskFilterRaw(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSubmitting}
          >
            {t('generateScheduleModal.huy')}
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            <Sparkles aria-hidden="true" className="h-4 w-4" />
            {isSubmitting
              ? t('generateScheduleModal.dangTaoLich')
              : t('generateScheduleModal.taoLichThongMinh')}
          </Button>
        </div>
      </form>
    </GroupDialog>
  )
}
