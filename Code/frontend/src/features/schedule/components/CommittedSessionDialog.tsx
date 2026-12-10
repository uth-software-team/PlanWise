import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { useId, useMemo, useState, type FormEvent } from 'react'
import { AlertCircle, CheckCircle2, Lock, Save } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { toZonedLocalInput } from '@/lib/zoned-time'
import type { ManualActionResult } from '../api/scheduleApi'
import {
  formatRangeInZone,
  resolveFormInput,
  validateManualRange,
  type CompletableSession,
  type FormInput,
} from '../calendarTime'
import type { CommittedSession, SessionMoveRequest } from '../types'

interface CommittedSessionDialogProps {
  session: CommittedSession | null
  timeZone: string
  isBusy: boolean
  focusFallback?: () => HTMLElement | null
  onClose: () => void
  onMoveSession: (sessionId: number, request: SessionMoveRequest) => Promise<ManualActionResult>
  onCompleteSession: (session: CompletableSession) => void
}

function fieldProblem(input: FormInput, label: string): string | null {
  if (input.kind === 'missing') {
    return i18n.t('committedSessionDialog.labelGioNayKhongTon', { label })
  }
  if (input.kind === 'invalid')
    return i18n.t('committedSessionDialog.labelGioNhapKhongHop', { label })
  return null
}

export function CommittedSessionDialog({
  session,
  timeZone,
  isBusy,
  focusFallback,
  onClose,
  onMoveSession,
  onCompleteSession,
}: CommittedSessionDialogProps) {
  const { t } = useTranslation()
  return (
    <GroupDialog
      open={session !== null}
      onOpenChange={(open) => {
        if (!open && !isBusy) onClose()
      }}
      title={session?.taskTitle ?? t('committedSessionDialog.phienDaChot')}
      description={
        session
          ? t('committedSessionDialog.congViecSessiontaskidPhienSessionsessionid', {
              sessionTaskId: session.taskId,
              sessionSessionId: session.sessionId,
            })
          : undefined
      }
      focusFallback={focusFallback}
    >
      {session && (
        <CommittedSessionBody
          key={`${session.sessionId}:${session.version ?? 'nv'}:${session.startAt}:${session.endAt}`}
          session={session}
          timeZone={timeZone}
          isBusy={isBusy}
          onClose={onClose}
          onMoveSession={onMoveSession}
          onCompleteSession={onCompleteSession}
        />
      )}
    </GroupDialog>
  )
}

function CommittedSessionBody({
  session,
  timeZone,
  isBusy,
  onClose,
  onMoveSession,
  onCompleteSession,
}: {
  session: CommittedSession
  timeZone: string
  isBusy: boolean
  onClose: () => void
  onMoveSession: (sessionId: number, request: SessionMoveRequest) => Promise<ManualActionResult>
  onCompleteSession: (session: CompletableSession) => void
}) {
  const { t } = useTranslation()
  const [startLocal, setStartLocal] = useState(() => toZonedLocalInput(session.startAt, timeZone))
  const [endLocal, setEndLocal] = useState(() => toZonedLocalInput(session.endAt, timeZone))
  const [error, setError] = useState<string | null>(null)
  const [staleRequired, setStaleRequired] = useState(false)
  const [renderNowMs] = useState(() => Date.now())

  const startId = useId()
  const endId = useId()

  const startInput = resolveFormInput(startLocal, session.startAt, timeZone)
  const endInput = resolveFormInput(endLocal, session.endAt, timeZone)

  const hasValidVersion =
    typeof session.version === 'number' &&
    Number.isSafeInteger(session.version) &&
    session.version >= 0
  const hasStarted = Date.parse(session.startAt) <= renderNowMs
  const canMove = session.status === 'CONFIRMED' && hasValidVersion && !hasStarted

  const rangeCheck = useMemo(() => {
    if (!('iso' in startInput) || !('iso' in endInput)) return null
    return validateManualRange(startInput.iso, endInput.iso, timeZone)
  }, [startInput, endInput, timeZone])

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (isBusy || !canMove || session.version === undefined) return
    setError(null)
    setStaleRequired(false)

    const problem =
      fieldProblem(startInput, t('committedSessionDialog.gioBatDau')) ??
      fieldProblem(endInput, t('committedSessionDialog.gioKetThuc'))
    if (problem || !('iso' in startInput) || !('iso' in endInput)) {
      setError(problem ?? t('committedSessionDialog.khoangThoiGianKhongHop'))
      return
    }

    const check = validateManualRange(startInput.iso, endInput.iso, timeZone)
    if (!check.ok) {
      setError(check.message ?? t('committedSessionDialog.khoangThoiGianKhongHop'))
      return
    }

    const res = await onMoveSession(session.sessionId, {
      startAt: startInput.iso,
      endAt: endInput.iso,
      version: session.version,
    })
    if (res.ok) {
      onClose()
      return
    }
    setError(res.error)
    if (res.staleVersion) {
      setStaleRequired(true)
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <Badge variant="confirmed">
            {session.status === 'COMPLETED'
              ? t('committedSessionDialog.daHoanThanh')
              : t('committedSessionDialog.daChot')}
          </Badge>
          {hasValidVersion && (
            <span className="text-muted-foreground">
              {t('committedSessionDialog.phienBanVSessionversion', {
                sessionVersion: session.version,
              })}
            </span>
          )}
        </div>
        <span className="font-medium text-foreground">
          {formatRangeInZone(session.startAt, session.endAt, timeZone)}
        </span>
      </div>

      {!canMove && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
          <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {session.status === 'COMPLETED'
              ? t('committedSessionDialog.phienDaHoanThanhNen')
              : hasStarted
                ? t('committedSessionDialog.phienDaBatDauHoac')
                : t('committedSessionDialog.phienNayChuaCoThong')}
          </span>
        </div>
      )}

      {canMove && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor={startId} className="text-xs font-medium">
                {t('committedSessionDialog.batDauMoiTimezone', { timeZone })}
              </Label>
              <Input
                id={startId}
                type="datetime-local"
                value={startLocal}
                onChange={(e) => setStartLocal(e.target.value)}
                disabled={isBusy}
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor={endId} className="text-xs font-medium">
                {t('committedSessionDialog.ketThucMoiTimezone', { timeZone })}
              </Label>
              <Input
                id={endId}
                type="datetime-local"
                value={endLocal}
                onChange={(e) => setEndLocal(e.target.value)}
                disabled={isBusy}
                className="mt-1"
              />
            </div>
          </div>

          {rangeCheck && !rangeCheck.ok && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive-border bg-destructive-soft p-3 text-xs text-destructive-soft-foreground"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{rangeCheck.message}</span>
            </div>
          )}
        </>
      )}

      {staleRequired && (
        <div
          role="status"
          className="rounded-lg border border-warning-border bg-warning-soft p-3 text-xs text-warning-soft-foreground"
        >
          {t('committedSessionDialog.phienBanVuaDuocLam')}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive-border bg-destructive-soft p-3 text-xs text-destructive-soft-foreground"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div>
          {session.status === 'CONFIRMED' && hasValidVersion && (
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => {
                const version = session.version!
                onClose()
                onCompleteSession({
                  sessionId: session.sessionId,
                  version,
                  title: session.taskTitle,
                  endAt: session.endAt,
                })
              }}
            >
              <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
              {t('committedSessionDialog.hoanThanhPhien')}
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={isBusy}>
            {t('committedSessionDialog.dong')}
          </Button>
          {canMove && (
            <Button type="submit" disabled={isBusy}>
              <Save aria-hidden="true" className="h-4 w-4" />
              {isBusy
                ? t('committedSessionDialog.dangLuu')
                : t('committedSessionDialog.luuThayDoi')}
            </Button>
          )}
        </div>
      </div>
    </form>
  )
}
