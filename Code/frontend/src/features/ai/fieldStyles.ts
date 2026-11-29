import type { ReactNode } from 'react'

/** Shared look of native `<textarea>` / `<select>` controls; matches `components/ui/input.tsx` (boundary ≥ 3:1). */
export const CONTROL_CLASS =
  'w-full min-w-0 rounded-md border border-muted-foreground/70 bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40'

/** Ids of a control's error and hint (as rendered by `Field`), joined for `aria-describedby`. */
export function describedBy(id: string, hint?: ReactNode, error?: string): string | undefined {
  return (
    [error ? `${id}-error` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined
  )
}
