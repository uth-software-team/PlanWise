import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

/** One look for every native `<select>`: boundary ≥ 3:1, solid focus ring, same heights as `Input`. */
const nativeSelectVariants = cva(
  'min-w-0 rounded-md border border-muted-foreground/70 bg-background text-foreground shadow-xs transition-[color,border-color,box-shadow] duration-150 outline-none hover:border-foreground/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
  {
    variants: {
      size: {
        default: 'h-11 w-full px-3 text-base md:h-10 md:text-sm',
        /** Inline, next to text or inside a list row. */
        sm: 'h-9 w-auto px-2 text-xs font-medium',
      },
    },
    defaultVariants: { size: 'default' },
  },
)

function NativeSelect({
  className,
  size,
  ...props
}: Omit<React.ComponentProps<'select'>, 'size'> & VariantProps<typeof nativeSelectVariants>) {
  return (
    <select
      data-slot="native-select"
      className={cn(nativeSelectVariants({ size }), className)}
      {...props}
    />
  )
}

export { NativeSelect, nativeSelectVariants }
