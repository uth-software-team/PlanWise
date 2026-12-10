import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, ExternalLink, Link2, Plus, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import {
  GROUP_TASK_LINK_LABEL_MAX,
  GROUP_TASK_LINKS_MAX,
  GROUP_TASK_URL_MAX,
  isSafeHttpUrl,
  type LinkDraft,
  type LinkRowError,
  type ReferenceLink,
} from '../groupTaskContent'

type ReferenceLinksListProps = {
  links: readonly ReferenceLink[]
}

/** Ordered clickable reference links for Group Task detail. Only safe http(s) URLs are rendered as links. */
export function ReferenceLinksList({ links }: ReferenceLinksListProps) {
  const { t } = useTranslation()
  if (links.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('referenceLinksEditor.khongCoLienKetTham')}
      </p>
    )
  }
  return (
    <ol className="space-y-1.5">
      {links.map((link, index) => {
        const url = typeof link.url === 'string' ? link.url : ''
        const label = typeof link.label === 'string' && link.label.trim() ? link.label.trim() : url
        if (!isSafeHttpUrl(url)) return null
        return (
          <li key={`${index}:${url}`} className="flex items-start gap-2 text-sm">
            <span className="mt-0.5 text-xs font-medium text-muted-foreground">{index + 1}.</span>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-w-0 items-center gap-1.5 break-all font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Link2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>{label}</span>
              <ExternalLink aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            </a>
          </li>
        )
      })}
    </ol>
  )
}

type ReferenceLinksEditorProps = {
  idPrefix: string
  links: readonly LinkDraft[]
  onChange: (next: LinkDraft[]) => void
  rowErrors?: Record<number, LinkRowError>
  listError?: string
  disabled?: boolean
}

/** Ordered reference link editor (max 10 links, absolute http(s) URL ≤ 2048 chars, optional label ≤ 120 chars). */
export function ReferenceLinksEditor({
  idPrefix,
  links,
  onChange,
  rowErrors = {},
  listError,
  disabled = false,
}: ReferenceLinksEditorProps) {
  const { t } = useTranslation()
  const headingId = useId()
  function addRow() {
    if (links.length >= GROUP_TASK_LINKS_MAX) return
    onChange([...links, { url: '', label: '' }])
  }

  function updateRow(index: number, patch: Partial<LinkDraft>) {
    onChange(links.map((row, idx) => (idx === index ? { ...row, ...patch } : row)))
  }

  function removeRow(index: number) {
    onChange(links.filter((_, idx) => idx !== index))
  }

  function moveRow(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= links.length) return
    const next = [...links]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    onChange(next)
  }

  return (
    <div role="group" aria-labelledby={headingId} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label id={headingId}>
          {t('referenceLinksEditor.lienKetThamKhaoLinks', {
            links: links.length,
            GROUP_TASK_LINKS_MAX,
          })}
        </Label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || links.length >= GROUP_TASK_LINKS_MAX}
          onClick={addRow}
        >
          <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          {t('referenceLinksEditor.themLienKet')}
        </Button>
      </div>

      {listError && (
        <p role="alert" className="text-xs text-destructive">
          {listError}
        </p>
      )}

      {links.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          {t('referenceLinksEditor.chuaCoLienKetNao')} {GROUP_TASK_LINKS_MAX}).
        </p>
      ) : (
        <div className="space-y-2.5">
          {links.map((row, index) => {
            const err = rowErrors[index]
            const urlId = `${idPrefix}-url-${index}`
            const labelId = `${idPrefix}-label-${index}`
            return (
              <div
                key={index}
                className="space-y-2 rounded-md border border-border bg-muted/20 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t('referenceLinksEditor.lienKetIndex', { index: index + 1 })}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      disabled={disabled || index === 0}
                      aria-label={t('referenceLinksEditor.duaLienKetIndexLen', {
                        index: index + 1,
                      })}
                      onClick={() => moveRow(index, -1)}
                    >
                      <ArrowUp aria-hidden="true" className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      disabled={disabled || index === links.length - 1}
                      aria-label={t('referenceLinksEditor.duaLienKetIndexXuong', {
                        index: index + 1,
                      })}
                      onClick={() => moveRow(index, 1)}
                    >
                      <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-destructive hover:text-destructive"
                      disabled={disabled}
                      aria-label={t('referenceLinksEditor.xoaLienKetIndex', { index: index + 1 })}
                      onClick={() => removeRow(index)}
                    >
                      <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor={urlId} className="text-xs">
                      URL (http/https)
                    </Label>
                    <Input
                      id={urlId}
                      type="url"
                      value={row.url}
                      disabled={disabled}
                      maxLength={GROUP_TASK_URL_MAX}
                      placeholder="https://example.com/document"
                      aria-invalid={err?.url ? true : undefined}
                      onChange={(event) => updateRow(index, { url: event.target.value })}
                    />
                    {err?.url && <p className="text-xs text-destructive">{err.url}</p>}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={labelId} className="text-xs">
                      {t('referenceLinksEditor.nhanHienThiTuyChon')}
                    </Label>
                    <Input
                      id={labelId}
                      value={row.label}
                      disabled={disabled}
                      maxLength={GROUP_TASK_LINK_LABEL_MAX}
                      placeholder={t('referenceLinksEditor.viDuTaiLieuDac')}
                      aria-invalid={err?.label ? true : undefined}
                      onChange={(event) => updateRow(index, { label: event.target.value })}
                    />
                    {err?.label && <p className="text-xs text-destructive">{err.label}</p>}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
