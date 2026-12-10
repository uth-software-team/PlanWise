import * as React from 'react'
import { cn } from '@/lib/utils'

/** Multi-line text control with the same boundary (≥ 3:1), focus ring and invalid state as `Input`. */
function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'w-full min-w-0 rounded-md border border-muted-foreground/70 bg-transparent px-3 py-2 text-base shadow-xs transition-[color,border-color,box-shadow] duration-150 outline-none hover:border-foreground/60 placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30',
        'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring',
        'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
        className,
      )}
      {...props}
    />
  )
}

export { Textarea }
