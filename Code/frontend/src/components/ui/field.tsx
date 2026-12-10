import type { ReactNode } from 'react'

import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/** Id of the error message rendered for the control `id` (by `Field`, or by hand with `fieldErrorId`). */
export function fieldErrorId(id: string): string {
  return `${id}-error`
}

/** Id of the hint rendered for the control `id`. */
export function fieldHintId(id: string): string {
  return `${id}-hint`
}

/** `aria-describedby` for a control with an optional hint and error (error first); undefined when neither. */
export function fieldDescribedBy(
  id: string,
  hint?: ReactNode,
  error?: ReactNode,
): string | undefined {
  return (
    [error ? fieldErrorId(id) : '', hint ? fieldHintId(id) : ''].filter(Boolean).join(' ') ||
    undefined
  )
}

/** Props to spread on the control so its label, hint and error are announced. */
export type FieldControlProps = {
  id: string
  'aria-invalid': true | undefined
  'aria-describedby': string | undefined
}

type FieldProps = {
  id: string
  label: ReactNode
  hint?: ReactNode
  error?: ReactNode
  /** `sm` = compact dialogs (xs label and messages). */
  size?: 'default' | 'sm'
  className?: string
  /** A node (that sets the ids itself) or a function that receives the wired control props. */
  children: ReactNode | ((control: FieldControlProps) => ReactNode)
}

/** Label + control + optional error and hint, with ids wired for `aria-describedby` (UI/UX audit A11Y-05). */
export function Field({
  id,
  label,
  hint,
  error,
  size = 'default',
  className,
  children,
}: FieldProps) {
  const compact = size === 'sm'
  const control: FieldControlProps = {
    id,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': fieldDescribedBy(id, hint, error),
  }
  const message = compact ? 'text-xs' : 'text-sm'

  return (
    <div className={cn(compact ? 'space-y-1' : 'space-y-2', className)}>
      <Label htmlFor={id} className={compact ? 'text-xs font-medium' : undefined}>
        {label}
      </Label>
      {typeof children === 'function' ? children(control) : children}
      {error && (
        <p id={fieldErrorId(id)} className={cn(message, 'text-destructive')}>
          {error}
        </p>
      )}
      {hint && (
        <p id={fieldHintId(id)} className={cn(message, 'text-muted-foreground')}>
          {hint}
        </p>
      )}
    </div>
  )
}
