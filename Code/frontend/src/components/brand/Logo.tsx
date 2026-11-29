import { useId } from 'react'

import { cn } from '@/lib/utils'

// The one approved PlanWise logo (UI-01, approved by TV1 2026-11-29). Same geometry as public/favicon.svg.
// The mark keeps its own colours in every theme; only the wordmark text adapts (brand-ink / brand gradient tokens).

/** Brand gradient stops of the mark. Fixed on purpose: the symbol must look the same in light and dark mode. */
const MARK_GRADIENT = ['#3b82f6', '#4f46e5', '#7c3aed'] as const
const MARK_CHECK = '#4f46e5'
const MARK_SPARKLE = '#7c3aed'

type LogoMarkProps = {
  /** Rendered size in px (square). */
  size?: number
  className?: string
}

/** Brand symbol only: calendar, check and AI sparkle. Decorative; the visible name or a label names it. */
export function LogoMark({ size = 36, className }: LogoMarkProps) {
  // Unique per instance: several logos on one page must not share a gradient id.
  const gradientId = `pw-mark-${useId().replace(/:/g, '')}`
  const fill = `url(#${gradientId})`

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={cn('shrink-0', className)}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={MARK_GRADIENT[0]} />
          <stop offset="0.55" stopColor={MARK_GRADIENT[1]} />
          <stop offset="1" stopColor={MARK_GRADIENT[2]} />
        </linearGradient>
      </defs>
      <rect x="1" y="6" width="23" height="23" rx="6" fill={fill} />
      <rect x="6.25" y="2.5" width="3" height="6.5" rx="1.5" fill={fill} />
      <rect x="15.75" y="2.5" width="3" height="6.5" rx="1.5" fill={fill} />
      <rect x="4.5" y="12" width="16" height="14" rx="3" fill="#fff" />
      <path
        d="M8.4 19.2l2.8 2.8 5.6-5.6"
        fill="none"
        stroke={MARK_CHECK}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M27 1.2l1.15 3.15L31.3 5.5l-3.15 1.15L27 9.8l-1.15-3.15L22.7 5.5l3.15-1.15z"
        fill={MARK_SPARKLE}
      />
    </svg>
  )
}

type LogoProps = {
  /** White wordmark with the mark on a translucent tile, for the gradient auth panel. */
  inverted?: boolean
  /** Shows "AI Smart Scheduling" under the name (login/register only, TV1 decision). */
  tagline?: boolean
  /** md = sidebar/header; lg = auth pages. */
  size?: 'md' | 'lg'
  className?: string
}

const BRAND_NAME = 'PlanWise'
const BRAND_TAGLINE = 'AI Smart Scheduling'

/** Full lockup: mark + "PlanWise" wordmark (+ optional tagline). */
export function Logo({ inverted = false, tagline = false, size = 'md', className }: LogoProps) {
  const markSize = size === 'lg' ? 40 : 34
  const mark = <LogoMark size={markSize} />

  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      {inverted ? (
        <span className="inline-flex rounded-xl bg-white/15 p-1.5 ring-1 ring-white/25">
          {mark}
        </span>
      ) : (
        mark
      )}
      <span className="flex flex-col">
        {/* Two colours visually, one word for screen readers. */}
        <span className="sr-only">{BRAND_NAME}</span>
        <span
          aria-hidden="true"
          className={cn(
            'leading-none font-bold tracking-tight',
            size === 'lg' ? 'text-2xl' : 'text-xl',
          )}
        >
          <span className={inverted ? 'text-white' : 'text-brand-ink'}>Plan</span>
          <span
            className={
              inverted
                ? 'text-white'
                : 'bg-gradient-to-r from-brand-indigo to-brand-violet bg-clip-text text-transparent'
            }
          >
            Wise
          </span>
        </span>
        {tagline && (
          <span
            className={cn(
              'mt-1 text-xs font-medium tracking-wide',
              inverted ? 'text-white/85' : 'text-muted-foreground',
            )}
          >
            {BRAND_TAGLINE}
          </span>
        )}
      </span>
    </span>
  )
}
