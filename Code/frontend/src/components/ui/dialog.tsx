import { useRef, type ReactNode } from 'react'
import { XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useTranslation } from 'react-i18next'

export type DialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Required: names the dialog for screen readers (aria-labelledby). */
  title: string
  description?: string
  children: ReactNode
  /** Where focus goes on close when the opener element is gone. */
  focusFallback?: () => HTMLElement | null
}

/**
 * Accessible modal on Radix Dialog: focus trap, Esc and outside click close it,
 * focus returns to the opener (or `focusFallback`), and title/description are announced.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  focusFallback,
}: DialogProps) {
  const { t } = useTranslation()
  const opener = useRef<HTMLElement | null>(null)

  // Controlled dialogs have no Radix Trigger. Radix fires this before it moves focus into the dialog, so
  // document.activeElement is still the button that opened it.
  function handleOpenAutoFocus() {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }

  function handleCloseAutoFocus(event: Event) {
    event.preventDefault()
    const target = opener.current?.isConnected ? opener.current : (focusFallback?.() ?? null)
    target?.focus()
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card p-6 shadow-xl data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0"
          onOpenAutoFocus={handleOpenAutoFocus}
          onCloseAutoFocus={handleCloseAutoFocus}
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <div className="flex shrink-0 items-start justify-between gap-4">
            <div className="min-w-0">
              <DialogPrimitive.Title className="text-lg font-semibold wrap-anywhere text-foreground">
                {title}
              </DialogPrimitive.Title>
              {description && (
                <DialogPrimitive.Description className="mt-1 text-sm wrap-anywhere text-muted-foreground">
                  {description}
                </DialogPrimitive.Description>
              )}
            </div>
            <DialogPrimitive.Close
              className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
              aria-label={t('common.close')}
            >
              <XIcon className="size-5" aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>
          {/* The body scrolls when the content is taller than the viewport; px-1/-mx-1 keep focus rings visible. */}
          <div className="-mx-1 mt-4 min-h-0 flex-1 overflow-y-auto px-1 pb-1">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
