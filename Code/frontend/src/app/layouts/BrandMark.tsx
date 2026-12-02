import { Logo } from '@/components/brand/Logo'

type BrandMarkProps = {
  inverted?: boolean
  tagline?: boolean
  size?: 'md' | 'lg'
}

/** Brand lockup used by the app shell and auth layout; delegates to the single shared Logo (UI-01). */
export function BrandMark({ inverted = false, tagline = false, size = 'md' }: BrandMarkProps) {
  return <Logo inverted={inverted} tagline={tagline} size={size} />
}
