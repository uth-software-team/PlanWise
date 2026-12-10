import i18n from 'i18next'
import { useTranslation } from 'react-i18next'
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Tag } from 'lucide-react'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CATEGORY_LABELS, TASK_CATEGORIES, type TaskCategory } from '@/features/tasks/types'
import { cn } from '@/lib/utils'

import { codePointCount, GROUP_TASK_OTHER_LABEL_MAX } from '../groupTaskContent'

type CategoryOption =
  | { kind: 'standard'; value: TaskCategory; label: string }
  | { kind: 'custom-other'; customLabel: string; label: string }

type CategoryComboboxProps = {
  id: string
  label?: string
  category: string
  categoryOtherLabel: string
  onChange: (category: TaskCategory | '', customLabel: string) => void
  categoryError?: string
  otherLabelError?: string
  disabled?: boolean
  legacyOtherWithoutLabel?: boolean
}

/**
 * Typable category dropdown for Group Task create/edit.
 * Users can pick a standard category (clearing any custom label) or explicitly use typed text as OTHER
 * with a trimmed label of at most 80 characters. Legacy OTHER without a label displays "Khác".
 */
export function CategoryCombobox({
  id,
  label = i18n.t('categoryCombobox.loaiCongViec'),
  category,
  categoryOtherLabel,
  onChange,
  categoryError,
  otherLabelError,
  disabled = false,
  legacyOtherWithoutLabel = false,
}: CategoryComboboxProps) {
  const { t } = useTranslation()
  const listboxId = useId()
  const otherInputId = `${id}-other-label`
  const containerRef = useRef<HTMLDivElement | null>(null)

  const displayOfCurrent = useMemo(() => {
    if (category === 'OTHER') {
      return categoryOtherLabel.trim()
        ? t('categoryCombobox.khacCategoryotherlabeltrim', {
            categoryOtherLabelTrim: categoryOtherLabel.trim(),
          })
        : t('categoryCombobox.khac')
    }
    if ((TASK_CATEGORIES as readonly string[]).includes(category)) {
      return CATEGORY_LABELS[category as TaskCategory]
    }
    return ''
  }, [category, categoryOtherLabel, t])

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState(displayOfCurrent)
  const [editingText, setEditingText] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  const inputValue = editingText ? query : displayOfCurrent

  const options: CategoryOption[] = useMemo(() => {
    const trimmed = editingText ? query.trim() : ''
    const lower = trimmed.toLowerCase()
    const standard: CategoryOption[] = TASK_CATEGORIES.filter((cat) => {
      if (!lower) return true
      return CATEGORY_LABELS[cat].toLowerCase().includes(lower) || cat.toLowerCase().includes(lower)
    }).map((cat) => ({
      kind: 'standard',
      value: cat,
      label: CATEGORY_LABELS[cat],
    }))

    const matchesStandardExact = TASK_CATEGORIES.some(
      (cat) => CATEGORY_LABELS[cat].toLowerCase() === lower || cat.toLowerCase() === lower,
    )
    if (trimmed && !matchesStandardExact) {
      standard.push({
        kind: 'custom-other',
        customLabel: trimmed,
        label: t('categoryCombobox.dungTrimmedLamLoaiKhac', { trimmed }),
      })
    }
    return standard
  }, [editingText, query, t])

  const safeActiveIndex = options.length > 0 ? Math.min(activeIndex, options.length - 1) : -1

  function commitOption(option: CategoryOption) {
    setEditingText(false)
    setOpen(false)
    if (option.kind === 'standard') {
      if (option.value === 'OTHER') {
        onChange('OTHER', categoryOtherLabel)
        setQuery(
          categoryOtherLabel.trim()
            ? t('categoryCombobox.khacCategoryotherlabeltrim', {
                categoryOtherLabelTrim: categoryOtherLabel.trim(),
              })
            : t('categoryCombobox.khac'),
        )
      } else {
        // Selecting a standard category clears the custom label.
        onChange(option.value, '')
        setQuery(CATEGORY_LABELS[option.value])
      }
      return
    }
    onChange('OTHER', option.customLabel)
    setQuery(t('categoryCombobox.khacOptioncustomlabel', { optionCustomLabel: option.customLabel }))
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveIndex(0)
      } else if (options.length > 0) {
        setActiveIndex((prev) => (prev + 1) % options.length)
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveIndex(Math.max(0, options.length - 1))
      } else if (options.length > 0) {
        setActiveIndex((prev) => (prev - 1 + options.length) % options.length)
      }
    } else if (event.key === 'Enter') {
      if (open && safeActiveIndex >= 0 && options[safeActiveIndex]) {
        event.preventDefault()
        commitOption(options[safeActiveIndex])
      }
    } else if (event.key === 'Escape') {
      if (open) {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        setEditingText(false)
        setQuery(displayOfCurrent)
      }
    }
  }

  const combinedError = categoryError || otherLabelError

  return (
    <div
      ref={containerRef}
      className="space-y-2"
      onBlur={(event) => {
        if (!containerRef.current?.contains(event.relatedTarget as Node | null)) {
          setOpen(false)
          setEditingText(false)
          setQuery(displayOfCurrent)
        }
      }}
    >
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={
            open && safeActiveIndex >= 0 ? `${listboxId}-opt-${safeActiveIndex}` : undefined
          }
          aria-invalid={categoryError ? true : undefined}
          aria-describedby={categoryError ? `${id}-error` : undefined}
          disabled={disabled}
          value={inputValue}
          placeholder={t('categoryCombobox.chonHoacGoTenLoai')}
          className="h-11 pr-9"
          onFocus={() => {
            if (disabled) return
            setOpen(true)
            setActiveIndex(0)
          }}
          onChange={(event) => {
            setEditingText(true)
            setQuery(event.target.value)
            setOpen(true)
            setActiveIndex(0)
          }}
          onKeyDown={handleKeyDown}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label={t('categoryCombobox.moDanhSachLoaiCong')}
          onClick={() => {
            if (disabled) return
            setOpen((prev) => !prev)
            setActiveIndex(0)
          }}
          className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground hover:text-foreground"
        >
          <ChevronDown aria-hidden="true" className="h-4 w-4" />
        </button>

        {open && (
          <ul
            id={listboxId}
            role="listbox"
            className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
          >
            {options.length === 0 ? (
              <li className="px-2.5 py-2 text-xs text-muted-foreground">
                {t('categoryCombobox.khongCoKetQuaPhu')}
              </li>
            ) : (
              options.map((opt, idx) => {
                const selected =
                  opt.kind === 'standard' && category === opt.value && opt.value !== 'OTHER'
                const active = idx === safeActiveIndex
                return (
                  <li
                    key={opt.kind === 'standard' ? opt.value : `custom:${opt.customLabel}`}
                    id={`${listboxId}-opt-${idx}`}
                    role="option"
                    aria-selected={selected}
                    onMouseDown={(event) => {
                      event.preventDefault()
                      commitOption(opt)
                    }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    className={cn(
                      'flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2.5 py-2 text-sm',
                      active && 'bg-accent text-accent-foreground',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {opt.kind === 'custom-other' && (
                        <Tag aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-primary" />
                      )}
                      <span className="truncate">{opt.label}</span>
                    </span>
                    {selected && <Check aria-hidden="true" className="h-4 w-4 shrink-0" />}
                  </li>
                )
              })
            )}
          </ul>
        )}
      </div>

      {category === 'OTHER' && (
        <div className="space-y-1.5 rounded-md border border-border bg-muted/30 p-3">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={otherInputId} className="text-xs">
              {t('categoryCombobox.customName', {
                kind: legacyOtherWithoutLabel
                  ? t('categoryCombobox.optionalLegacy')
                  : t('categoryCombobox.required'),
              })}
            </Label>
            <span className="text-xs text-muted-foreground">
              {codePointCount(categoryOtherLabel.trim())}/{GROUP_TASK_OTHER_LABEL_MAX}
            </span>
          </div>
          <Input
            id={otherInputId}
            value={categoryOtherLabel}
            disabled={disabled}
            placeholder={
              legacyOtherWithoutLabel
                ? t('categoryCombobox.khacCoTheGiuTrong')
                : t('categoryCombobox.viDuNghienCuu')
            }
            aria-invalid={otherLabelError ? true : undefined}
            aria-describedby={otherLabelError ? `${otherInputId}-error` : undefined}
            onChange={(event) => onChange('OTHER', event.target.value)}
          />
          {otherLabelError && (
            <p id={`${otherInputId}-error`} className="text-xs text-destructive">
              {otherLabelError}
            </p>
          )}
        </div>
      )}

      {categoryError && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {categoryError}
        </p>
      )}
      {!categoryError && category !== 'OTHER' && combinedError && (
        <p className="text-sm text-destructive">{combinedError}</p>
      )}
    </div>
  )
}
