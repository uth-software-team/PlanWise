import { Dialog, type DialogProps } from '@/components/ui/dialog'

/** Backwards-compatible alias for the accessible Radix-based Dialog. */
export function GroupDialog(props: DialogProps) {
  return <Dialog {...props} />
}
