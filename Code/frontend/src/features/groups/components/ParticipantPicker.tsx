import { useTranslation } from 'react-i18next'
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { CheckSquare, Search, Square, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import type { GroupMember } from '../api/groupsApi'
import { activeMembersOf, filterParticipants } from '../availability'
import { memberName } from '../labels'

type ParticipantPickerProps = {
  members: readonly GroupMember[]
  myUserId: number | undefined
  selectedIds: readonly number[]
  onChange: (nextIds: number[]) => void
  requiredIds?: readonly number[]
  onRequiredChange?: (nextRequiredIds: number[]) => void
  disabled?: boolean
  errorMessage?: string
}

/**
 * Shared participant picker used by both "Tìm giờ chung" and "Theo từng người".
 * Supports searching by name or partial email, Select All, selected count, required toggle, and keyboard navigation.
 */
export function ParticipantPicker({
  members,
  myUserId,
  selectedIds,
  onChange,
  requiredIds = [],
  onRequiredChange,
  disabled = false,
  errorMessage,
}: ParticipantPickerProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const searchId = useId()
  const labelId = useId()
  const errorId = useId()
  const itemRefs = useRef<Array<HTMLInputElement | null>>([])

  const activeMembers = activeMembersOf(members)
  const filteredMembers = filterParticipants(activeMembers, query)
  const selectedSet = new Set(selectedIds)
  const requiredSet = new Set(requiredIds)
  const allActiveIds = activeMembers.map((m) => m.userId as number)
  const allSelected = allActiveIds.length > 0 && allActiveIds.every((id) => selectedSet.has(id))

  function toggleRequired(userId: number) {
    if (disabled || !onRequiredChange || !selectedSet.has(userId)) return
    if (requiredSet.has(userId)) {
      onRequiredChange(requiredIds.filter((id) => id !== userId))
    } else {
      const next = new Set(requiredIds)
      next.add(userId)
      onRequiredChange(allActiveIds.filter((id) => next.has(id)))
    }
  }

  function toggleMember(userId: number) {
    if (disabled) return
    if (selectedSet.has(userId)) {
      onChange(selectedIds.filter((id) => id !== userId))
    } else {
      const next = new Set(selectedIds)
      next.add(userId)
      // Keep roster order for deterministic payloads and UI.
      onChange(allActiveIds.filter((id) => next.has(id)))
    }
  }

  function handleSelectAllToggle() {
    if (disabled) return
    onChange(allSelected ? [] : allActiveIds)
  }

  function handleListKeyDown(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (filteredMembers.length === 0) return
    let targetIndex: number | null = null
    if (event.key === 'ArrowDown') {
      targetIndex = (index + 1) % filteredMembers.length
    } else if (event.key === 'ArrowUp') {
      targetIndex = (index - 1 + filteredMembers.length) % filteredMembers.length
    } else if (event.key === 'Home') {
      targetIndex = 0
    } else if (event.key === 'End') {
      targetIndex = filteredMembers.length - 1
    }
    if (targetIndex !== null) {
      event.preventDefault()
      itemRefs.current[targetIndex]?.focus()
    }
  }

  return (
    <div
      className={cn(
        'rounded-lg border bg-background p-4',
        errorMessage ? 'border-destructive' : 'border-border',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span id={labelId} className="text-sm font-medium text-foreground">
            {t('participantPicker.thanhVienThamGia')}
          </span>
          <Badge variant={selectedIds.length > 0 ? 'neutral' : 'danger'}>
            {t('participantPicker.daChonSelectedidsActivemembers', {
              selectedIds: selectedIds.length,
              activeMembers: activeMembers.length,
            })}
          </Badge>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || activeMembers.length === 0}
          onClick={handleSelectAllToggle}
          className="h-9"
        >
          {allSelected ? (
            <>
              <Square aria-hidden="true" className="size-4" />
              {t('participantPicker.boChonTatCa')}
            </>
          ) : (
            <>
              <CheckSquare aria-hidden="true" className="size-4" />
              {t('participantPicker.chonTatCa')}
            </>
          )}
        </Button>
      </div>

      <div className="relative mt-3">
        <label htmlFor={searchId} className="sr-only">
          {t('participantPicker.timThanhVienTheoTen')}
        </label>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={searchId}
          type="text"
          value={query}
          disabled={disabled}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('participantPicker.timTheoTenHoacEmail')}
          aria-describedby={errorMessage ? errorId : undefined}
          className="pl-9 pr-9"
        />
        {query && (
          <button
            type="button"
            aria-label={t('participantPicker.xoaTuKhoaTimKiem')}
            onClick={() => setQuery('')}
            className="absolute top-1/2 right-2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>

      {activeMembers.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {t('participantPicker.nhomChuaCoThanhVien')}
        </p>
      ) : filteredMembers.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {t('participantPicker.khongTimThayThanhVien', { queryTrim: query.trim() })}
        </p>
      ) : (
        <ul
          aria-labelledby={labelId}
          className="mt-3 grid grid-cols-1 max-h-52 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2"
        >
          {filteredMembers.map((member, index) => {
            const userId = member.userId as number
            const checked = selectedSet.has(userId)
            const name = memberName(member, t('participantPicker.thanhVien'))
            const displayName =
              userId === myUserId ? t('participantPicker.nameBan', { name }) : name
            const showEmail = Boolean(member.email && member.email !== name)

            return (
              <li
                key={userId}
                className={cn(
                  'flex min-h-11 items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors',
                  checked
                    ? 'border-primary/50 bg-accent/50 text-foreground'
                    : 'border-border bg-card text-foreground hover:bg-muted/50',
                  disabled && 'opacity-60',
                )}
              >
                <label
                  className={cn(
                    'flex min-w-0 flex-1 cursor-pointer items-center gap-3',
                    disabled && 'cursor-not-allowed',
                  )}
                >
                  <input
                    ref={(el) => {
                      itemRefs.current[index] = el
                    }}
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => toggleMember(userId)}
                    onKeyDown={(e) => handleListKeyDown(e, index)}
                    className="size-4 shrink-0 rounded border-muted-foreground/70 accent-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{displayName}</span>
                    {showEmail && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {member.email}
                      </span>
                    )}
                  </span>
                </label>
                {onRequiredChange && checked && (
                  <button
                    type="button"
                    disabled={disabled}
                    aria-pressed={requiredSet.has(userId)}
                    onClick={() => toggleRequired(userId)}
                    className={cn(
                      'shrink-0 cursor-pointer rounded-full border px-2 py-0.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      requiredSet.has(userId)
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {requiredSet.has(userId)
                      ? t('participantPicker.batBuoc')
                      : t('participantPicker.tuyChon')}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {errorMessage && (
        <p id={errorId} role="alert" className="mt-2 text-sm text-destructive">
          {errorMessage}
        </p>
      )}
    </div>
  )
}
