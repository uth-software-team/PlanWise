import { useTranslation } from 'react-i18next'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { FormAlert } from '@/features/auth/components/FormField'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { cn } from '@/lib/utils'

import { normalizeReason } from '../api/assignmentsApi'

type ReasonActionDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  reasonLabel: string
  reasonPlaceholder?: string
  emptyReasonError: string
  confirmLabel: string
  destructive?: boolean
  busy: boolean
  children?: ReactNode
  /**
   * Runs the action with the trimmed non-blank reason.
   * Returns `null` on success (closes), a message to keep the dialog open, or `undefined` if dropped (closes).
   */
  onConfirm: (reason: string) => Promise<string | null | undefined>
  focusFallback?: () => HTMLElement | null
}

/**
 * Shared reason-required dialog for LEADER lifecycle actions (revoke, reopen, cancel).
 * Prevents duplicate submissions while in flight and resets local input/errors on close.
 */
export function ReasonActionDialog({
  open,
  onOpenChange,
  title,
  description,
  reasonLabel,
  reasonPlaceholder,
  emptyReasonError,
  confirmLabel,
  destructive = false,
  busy,
  children,
  onConfirm,
  focusFallback,
}: ReasonActionDialogProps) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const submittingRef = useRef(false)
  const inputId = `${title.toLowerCase().replace(/\s+/g, '-')}-reason`

  function handleOpenChange(next: boolean) {
    if (!next && (submittingRef.current || busy)) return
    if (!next) {
      setReason('')
      setError(null)
    }
    onOpenChange(next)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submittingRef.current || busy) return
    const normalized = normalizeReason(reason)
    if (normalized === null) {
      setError(emptyReasonError)
      return
    }
    setError(null)
    submittingRef.current = true
    try {
      const message = await onConfirm(normalized)
      if (message) setError(message)
      else {
        setReason('')
        setError(null)
        onOpenChange(false)
      }
    } finally {
      submittingRef.current = false
    }
  }

  return (
    <GroupDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={title}
      description={description}
      focusFallback={focusFallback}
    >
      <form noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        {children}
        <FormAlert message={error} />
        <div className="space-y-2">
          <Label htmlFor={inputId}>{reasonLabel}</Label>
          <textarea
            id={inputId}
            rows={3}
            value={reason}
            placeholder={reasonPlaceholder}
            onChange={(event) => setReason(event.target.value)}
            className={cn(
              'w-full rounded-md border border-muted-foreground/70 bg-background p-3 text-sm outline-none',
              'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring',
            )}
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={busy}
            onClick={() => handleOpenChange(false)}
          >
            {t('reasonActionDialog.huy')}
          </Button>
          <Button
            type="submit"
            variant={destructive ? 'destructive' : 'default'}
            className="h-11 focus-visible:ring-ring"
            disabled={busy}
          >
            {busy ? t('reasonActionDialog.dangXuLy') : confirmLabel}
          </Button>
        </div>
      </form>
    </GroupDialog>
  )
}
