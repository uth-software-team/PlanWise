import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

type PageHeaderProps = {
  /** Small uppercase label above the title, e.g. "Không gian cộng tác". */
  eyebrow?: string
  title: ReactNode
  description?: ReactNode
  /** Page actions; aligned right, level with the description on wide screens (team design). */
  actions?: ReactNode
  /** id of the h1, referenced by the page's aria-labelledby. */
  titleId?: string
  className?: string
}

/** Shared page title block (UI-02): eyebrow, h1, description and actions, same on every app page. */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  titleId = 'page-title',
  className,
}: PageHeaderProps) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-x-6 gap-y-4', className)}>
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-xs font-semibold tracking-widest text-muted-foreground uppercase">
            {eyebrow}
          </p>
        )}
        <h1
          id={titleId}
          className={cn(
            'text-3xl font-bold tracking-tight text-foreground',
            eyebrow ? 'mt-2' : undefined,
          )}
        >
          {title}
        </h1>
        {description && <p className="mt-2 text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
    </div>
  )
}
