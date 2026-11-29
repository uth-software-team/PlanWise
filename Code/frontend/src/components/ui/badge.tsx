import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold transition-colors',
  {
    variants: {
      variant: {
        proposed: 'bg-warning-soft text-warning-soft-foreground border border-warning-border',
        confirmed: 'bg-success-soft text-success-soft-foreground border border-success-border',
        danger:
          'bg-destructive-soft text-destructive-soft-foreground border border-destructive-border',
        neutral: 'bg-muted text-foreground border border-border',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />
}
