import i18n from 'i18next'
import { useTranslation } from 'react-i18next'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { GroupMember } from '@/features/groups/api/groupsApi'
import { memberName } from '@/features/groups/labels'
import type { PageResponse } from '@/features/tasks/types'
import { cn } from '@/lib/utils'

import {
  assignableMembers,
  filterAssignableMembers,
  loadAllAssignableMembers,
} from '../api/assignmentsApi'

type MemberComboboxProps = {
  id: string
  label: string
  members: readonly GroupMember[]
  /** Optional paginated fetcher; when present, loads every page of eligible members beyond page 0. */
  loadMembersPage?: (page: number) => Promise<PageResponse<GroupMember>>
  myUserId: number
  selectedUserId: number | null
  onSelect: (userId: number | null) => void
  error?: string
  disabled?: boolean
  placeholder?: string
}

/**
 * Shared typable member selector for Assign and Reassign.
 * Searches by name or partial email, renders display name above full email, submits the selected userId,
 * supports Arrow keys / Enter / Escape, and handles paginated member sources when supplied.
 */
export function MemberCombobox({
  id,
  label,
  members,
  loadMembersPage,
  myUserId,
  selectedUserId,
  onSelect,
  error,
  disabled = false,
  placeholder = i18n.t('memberCombobox.timTheoTenHoacEmail'),
}: MemberComboboxProps) {
  const { t } = useTranslation()
  const listboxId = useId()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [pagedMembers, setPagedMembers] = useState<GroupMember[] | null>(null)
  const [loadingPages, setLoadingPages] = useState(false)

  useEffect(() => {
    if (!loadMembersPage) return
    let active = true
    void Promise.resolve()
      .then(() => {
        if (active) setLoadingPages(true)
        return loadAllAssignableMembers(loadMembersPage)
      })
      .then((all) => {
        if (active) setPagedMembers(all)
      })
      .catch(() => {
        if (active) setPagedMembers(null)
      })
      .finally(() => {
        if (active) setLoadingPages(false)
      })
    return () => {
      active = false
    }
  }, [loadMembersPage])

  const eligible = useMemo(
    () => assignableMembers(loadMembersPage && pagedMembers ? pagedMembers : members),
    [loadMembersPage, pagedMembers, members],
  )

  const selectedMember = useMemo(
    () => eligible.find((m) => m.userId === selectedUserId) ?? null,
    [eligible, selectedUserId],
  )
  const selectedDisplay = selectedMember
    ? `${memberName(selectedMember, t('memberCombobox.thanhVien'))}${selectedMember.userId === myUserId ? t('memberCombobox.ban') : ''}`
    : ''

  const [open, setOpen] = useState(false)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const matches = useMemo(
    () => filterAssignableMembers(eligible, searching ? query : ''),
    [eligible, searching, query],
  )
  const safeActiveIndex = matches.length > 0 ? Math.min(activeIndex, matches.length - 1) : -1

  function commitSelection(member: GroupMember) {
    if (member.userId === undefined) return
    onSelect(member.userId)
    setSearching(false)
    setQuery('')
    setOpen(false)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveIndex(0)
      } else if (matches.length > 0) {
        setActiveIndex((prev) => (prev + 1) % matches.length)
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveIndex(Math.max(0, matches.length - 1))
      } else if (matches.length > 0) {
        setActiveIndex((prev) => (prev - 1 + matches.length) % matches.length)
      }
    } else if (event.key === 'Enter') {
      if (open && safeActiveIndex >= 0 && matches[safeActiveIndex]) {
        event.preventDefault()
        commitSelection(matches[safeActiveIndex])
      }
    } else if (event.key === 'Escape') {
      if (open) {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        setSearching(false)
        setQuery('')
      }
    }
  }

  return (
    <div
      ref={containerRef}
      className="space-y-2"
      onBlur={(event) => {
        if (!containerRef.current?.contains(event.relatedTarget as Node | null)) {
          setOpen(false)
          setSearching(false)
          setQuery('')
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
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          disabled={disabled}
          value={searching ? query : selectedDisplay}
          placeholder={placeholder}
          className="h-11 pr-9"
          onFocus={() => {
            if (disabled) return
            setOpen(true)
            setActiveIndex(0)
          }}
          onChange={(event) => {
            const next = event.target.value
            setSearching(true)
            setQuery(next)
            setOpen(true)
            setActiveIndex(0)
            if (next.trim() === '') onSelect(null)
          }}
          onKeyDown={handleKeyDown}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label={t('memberCombobox.moDanhSachLabeltolowercase', {
            labelToLowerCase: label.toLowerCase(),
          })}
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
            className="absolute z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
          >
            {loadingPages && matches.length === 0 ? (
              <li className="px-2.5 py-2 text-xs text-muted-foreground">
                {t('memberCombobox.dangTaiThanhVien')}
              </li>
            ) : matches.length === 0 ? (
              <li className="px-2.5 py-2 text-xs text-muted-foreground">
                {t('memberCombobox.khongTimThayThanhVien')}
              </li>
            ) : (
              matches.map((member, index) => {
                const uid = member.userId as number
                const selected = uid === selectedUserId
                const active = index === safeActiveIndex
                const name = memberName(member, t('memberCombobox.thanhVien'))
                return (
                  <li
                    key={uid}
                    id={`${listboxId}-opt-${index}`}
                    role="option"
                    aria-selected={selected}
                    onMouseDown={(event) => {
                      event.preventDefault()
                      commitSelection(member)
                    }}
                    onMouseEnter={() => setActiveIndex(index)}
                    className={cn(
                      'flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2.5 py-2',
                      active && 'bg-accent text-accent-foreground',
                    )}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {name}
                        {uid === myUserId ? t('memberCombobox.ban') : ''}
                      </p>
                      {member.email && (
                        <p className="truncate text-xs text-muted-foreground">{member.email}</p>
                      )}
                    </div>
                    {selected && <Check aria-hidden="true" className="h-4 w-4 shrink-0" />}
                  </li>
                )
              })
            )}
          </ul>
        )}
      </div>

      {selectedMember?.email && !open && (
        <p className="text-xs text-muted-foreground">{selectedMember.email}</p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
