import { networkMessage } from '@/i18n/messages'
import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { NativeSelect } from '@/components/ui/native-select'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { RefreshCw, Send } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { FormAlert, FormField } from '@/features/auth/components/FormField'
import { useCurrentUser } from '@/features/auth/session'
import type { GroupMember } from '@/features/groups/api/groupsApi'
import { CategoryCombobox } from '@/features/groups/components/CategoryCombobox'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { ReferenceLinksEditor } from '@/features/groups/components/ReferenceLinksEditor'
import { listGroupTasks, type GroupTask } from '@/features/groups/api/groupTasksApi'
import { hierarchyErrorText, parentCandidates } from '@/features/groups/groupTaskHierarchy'
import {
  codePointCount,
  GROUP_TASK_DESCRIPTION_MAX,
  type LinkDraft,
  type LinkRowError,
} from '@/features/groups/groupTaskContent'
import { deadlineFromInput, resolveTaskTimeZone } from '@/features/tasks/taskTime'
import { ApiError } from '@/lib/apiClient'
import { cn } from '@/lib/utils'

import {
  assignableMembers,
  buildNewTask,
  labelOf,
  PRIORITIES,
  PRIORITY_LABEL,
  type NewTaskErrors,
  type NewTaskForm,
} from '../api/assignmentsApi'
import { createAssignment, refreshAssignments, type RefreshResult } from '../groupAssignmentsStore'
import { MemberCombobox } from './MemberCombobox'

const EMPTY_FORM: NewTaskForm = {
  title: '',
  description: '',
  priority: 'MEDIUM',
  category: '',
  categoryOtherLabel: '',
  duration: '',
  deadline: '',
  referenceLinks: [],
}

/** Text for a definite create failure (the list was reloaded first for 403/404/409). */
function createErrorText(error: unknown): string {
  if (!(error instanceof ApiError)) return networkMessage()
  const hierarchy = hierarchyErrorText(error)
  if (hierarchy) return hierarchy
  switch (error.code) {
    case 'INVALID_INPUT':
      return i18n.t('assignTaskDialog.khongGiaoDuocViecHay')
    case 'FORBIDDEN':
      return i18n.t('assignTaskDialog.banKhongConLaTruong')
    case 'RESOURCE_NOT_FOUND':
      return i18n.t('assignTaskDialog.khongTimThayNhomThong')
    case 'ASSIGNMENT_ALREADY_ACTIVE':
      return i18n.t('assignTaskDialog.congViecNayDaDuoc')
    case 'DATA_CONFLICT':
      return i18n.t('assignTaskDialog.duLieuVuaThayDoi')
    default:
      return i18n.t('assignTaskDialog.khongGiaoDuocViecErrorstatus', { errorStatus: error.status })
  }
}

/** Field errors of a 400 (`newTask.title`, `newTask.referenceLinks[i].url`, …) mapped onto the form fields. */
function serverFieldErrors(error: unknown): NewTaskErrors {
  if (!(error instanceof ApiError)) return {}
  const result: NewTaskErrors = {}
  const linkRows: Record<number, LinkRowError> = {}
  for (const [key, msg] of Object.entries(error.fieldErrors)) {
    const linkMatch = /^(?:newTask\.)?referenceLinks\[(\d+)\]\.(url|label)$/.exec(key)
    if (linkMatch) {
      const idx = Number(linkMatch[1])
      linkRows[idx] = { ...linkRows[idx], [linkMatch[2]]: msg }
      continue
    }
    const name = key.split('.').pop() ?? key
    if (name === 'title') result.title = i18n.t('assignTaskDialog.tieuDeKhongHopLe')
    else if (name === 'description')
      result.description = msg || i18n.t('assignTaskDialog.moTaToiDa5000')
    else if (name === 'priority') result.priority = i18n.t('assignTaskDialog.mucUuTienKhongHop')
    else if (name === 'category') result.category = i18n.t('assignTaskDialog.loaiCongViecKhongHop')
    else if (name === 'categoryOtherLabel') {
      result.categoryOtherLabel = msg || i18n.t('assignTaskDialog.tenLoaiKhacKhongHop')
    } else if (name === 'estimatedDurationMinutes')
      result.duration = i18n.t('assignTaskDialog.thoiLuongKhongHopLe')
    else if (name === 'deadline') result.deadline = i18n.t('assignTaskDialog.hanChotKhongHopLe')
    else if (name === 'referenceLinks')
      result.referenceLinks = msg || i18n.t('assignTaskDialog.lienKetChuaHopLe')
  }
  if (Object.keys(linkRows).length > 0) result.linkRows = linkRows
  return result
}

type SelectFieldProps = {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
  children: ReactNode
}

/** Native select with the same label/error wiring as `FormField`. */
function SelectField({ id, label, value, onChange, error, children }: SelectFieldProps) {
  const errorId = error ? `${id}-error` : undefined
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={errorId}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </NativeSelect>
      {error && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

type AssignTaskDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The loaded group's id: sent as `newTask.groupId`. */
  groupId: number
  members: readonly GroupMember[]
  myUserId: number
  /** Store `pendingWrite`: a create or revoke is in flight. */
  pendingWrite: boolean
  /** A list GET is in flight: manual resubmission is disabled until it ends. */
  listPending: boolean
  /** A create was confirmed by its POST; `listRefresh` settles later with the outcome of the list reload. */
  onCreated: (listRefresh: Promise<RefreshResult>) => void
  /** True while the draft is kept after an unconfirmed create (the panel offers to reopen it). */
  onDraftChange: (hasDraft: boolean) => void
}

/**
 * LEADER creates a group task and assigns it in one POST. The form state lives here (not in the dialog content), so
 * every input survives an error or an unconfirmed create. After an unconfirmed create the only refresh offered is
 * GET-only; sending again is a deliberate click, because each POST may create a new task.
 */
export function AssignTaskDialog({
  open,
  onOpenChange,
  groupId,
  members,
  myUserId,
  pendingWrite,
  listPending,
  onCreated,
  onDraftChange,
}: AssignTaskDialogProps) {
  const { t } = useTranslation()
  const currentUser = useCurrentUser()
  const timeZone = resolveTaskTimeZone(
    currentUser.status === 'ready' ? currentUser.user.timezone : undefined,
  )

  const [assigneeId, setAssigneeId] = useState<number | null>(null)
  const [form, setForm] = useState<NewTaskForm>(EMPTY_FORM)
  const [errors, setErrors] = useState<NewTaskErrors & { assignee?: string }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [refreshNote, setRefreshNote] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [parents, setParents] = useState<
    | { state: 'loading' }
    | { state: 'error' }
    | { state: 'ready'; tasks: GroupTask[]; truncated: boolean }
  >({ state: 'loading' })
  // Set before the POST is sent, so a dismissal attempted meanwhile (Esc, outside click, X, Hủy) is ignored at once.
  const submittingRef = useRef(false)

  useEffect(() => {
    onDraftChange(unconfirmed)
  }, [unconfirmed, onDraftChange])

  // Parent candidates (PR-T07b): the 100 newest group tasks, read when the dialog opens; a failure only hides them.
  useEffect(() => {
    if (!open) return
    let active = true
    void Promise.resolve().then(() => {
      if (active) setParents({ state: 'loading' })
    })
    listGroupTasks(groupId, 0, 100)
      .then((page) => {
        if (!active) return
        setParents({
          state: 'ready',
          tasks: parentCandidates(page.content),
          truncated: page.totalElements > page.content.length,
        })
      })
      .catch(() => {
        if (active) setParents({ state: 'error' })
      })
    return () => {
      active = false
    }
  }, [open, groupId])

  const candidates = assignableMembers(members)

  function resetForm() {
    setAssigneeId(null)
    setForm(EMPTY_FORM)
    setErrors({})
    setFormError(null)
    setUnconfirmed(false)
    setRefreshNote(null)
  }

  function handleOpenChange(next: boolean) {
    // While the POST is pending the dialog stays open with its inputs: its outcome must be seen here.
    if (!next && submittingRef.current) return
    // An unconfirmed create keeps its inputs, so the user can compare with the list and decide.
    if (!next && !unconfirmed) resetForm()
    onOpenChange(next)
  }

  function setField<K extends keyof NewTaskForm>(name: K, value: NewTaskForm[K]) {
    setForm((current) => ({ ...current, [name]: value }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submittingRef.current || refreshing || listPending) return
    setFormError(null)
    setRefreshNote(null)
    const nextErrors: NewTaskErrors & { assignee?: string } = {}
    if (assigneeId === null || !candidates.some((member) => member.userId === assigneeId)) {
      nextErrors.assignee = t('assignTaskDialog.chonNguoiNhanViec')
    }
    const built = buildNewTask(form, groupId, (local) => deadlineFromInput(local, timeZone))
    if (!built.ok) Object.assign(nextErrors, built.errors)
    setErrors(nextErrors)
    if (!built.ok || nextErrors.assignee || assigneeId === null) return

    submittingRef.current = true
    setSubmitting(true)
    let result: Awaited<ReturnType<typeof createAssignment>>
    try {
      result = await createAssignment(assigneeId, built.task)
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
    // `stale` (page, group, account or role changed) shows nothing.
    if (result.status === 'created') {
      resetForm()
      onOpenChange(false)
      onCreated(result.listRefresh)
    } else if (result.status === 'busy') {
      setFormError(t('assignTaskDialog.dangTaiLaiDanhSach'))
    } else if (result.status === 'locked') {
      setFormError(t('assignTaskDialog.quyenCuaBanDangDuoc'))
    } else if (result.status === 'unconfirmed') {
      setUnconfirmed(true)
    } else if (result.status === 'error') {
      // A definite error of a retry does not settle the earlier unconfirmed attempt: its warning stays.
      setErrors(serverFieldErrors(result.error))
      setFormError(createErrorText(result.error))
    }
  }

  /**
   * GET only: it can never send the create POST again. When the list is loaded the dialog closes with the draft
   * kept, so the list behind it can be inspected; the panel offers to reopen the draft.
   */
  async function handleRefresh() {
    setRefreshing(true)
    const result = await refreshAssignments()
    setRefreshing(false)
    if (result === 'ok') {
      onOpenChange(false)
    } else if (result === 'locked') {
      setRefreshNote(t('assignTaskDialog.quyenCuaBanDangDuoc'))
    } else if (result === 'error') {
      setRefreshNote(t('assignTaskDialog.chuaTaiLaiDuocDanh'))
    } else if (result === 'lost') {
      setRefreshNote(t('assignTaskDialog.banKhongConQuyenXem'))
    }
  }

  const descriptionText = form.description ?? ''
  const linkDrafts: LinkDraft[] = form.referenceLinks ?? []

  return (
    <GroupDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t('assignTaskDialog.giaoViecMoi')}
      description={t('assignTaskDialog.taoCongViecChoNhom')}
    >
      <div className="max-h-[75vh] overflow-y-auto pr-1">
        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <FormAlert message={formError} />
          {unconfirmed && (
            <div
              role="alert"
              className="space-y-3 rounded-md border border-border bg-muted px-3 py-3 text-sm text-foreground"
            >
              <p>{t('assignTaskDialog.chuaXacNhanDuocKet')}</p>
              <Button
                type="button"
                variant="outline"
                className="h-11"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
              >
                <RefreshCw aria-hidden="true" />
                {refreshing ? t('assignTaskDialog.dangTai') : t('assignTaskDialog.taiLaiVaXemDanh')}
              </Button>
            </div>
          )}
          <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
            {refreshNote ?? ''}
          </p>

          {/* While the POST is pending the fields are locked, so an unconfirmed draft holds what was sent. */}
          <fieldset disabled={submitting} className="m-0 min-w-0 space-y-4 border-0 p-0">
            <MemberCombobox
              id="assign-assignee"
              label={t('assignTaskDialog.assignTo')}
              members={members}
              myUserId={myUserId}
              selectedUserId={assigneeId}
              onSelect={setAssigneeId}
              error={errors.assignee}
              disabled={submitting}
            />
            <FormField
              id="assign-title"
              label={t('assignTaskDialog.tieuDe')}
              value={form.title}
              onChange={(event) => setField('title', event.target.value)}
              error={errors.title}
              maxLength={255}
            />
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="assign-description">{t('assignTaskDialog.moTaTuyChon')}</Label>
                <span className="text-xs text-muted-foreground">
                  {codePointCount(descriptionText.trim())}/{GROUP_TASK_DESCRIPTION_MAX}
                </span>
              </div>
              <textarea
                id="assign-description"
                rows={3}
                value={descriptionText}
                placeholder={t('assignTaskDialog.moTaChiTietYeu')}
                aria-invalid={errors.description ? true : undefined}
                onChange={(event) => setField('description', event.target.value)}
                className={cn(
                  'w-full rounded-md border border-muted-foreground/70 bg-background p-3 text-sm text-foreground outline-none',
                  'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring',
                  errors.description && 'border-destructive',
                )}
              />
              {errors.description && (
                <p className="text-sm text-destructive">{errors.description}</p>
              )}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <SelectField
                id="assign-priority"
                label={t('assignTaskDialog.mucUuTien')}
                value={form.priority}
                onChange={(value) => setField('priority', value)}
                error={errors.priority}
              >
                {PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {labelOf(PRIORITY_LABEL, priority)}
                  </option>
                ))}
              </SelectField>
              <CategoryCombobox
                id="assign-category"
                category={form.category}
                categoryOtherLabel={form.categoryOtherLabel ?? ''}
                categoryError={errors.category}
                otherLabelError={errors.categoryOtherLabel}
                disabled={submitting}
                onChange={(nextCategory, nextOtherLabel) =>
                  setForm((cur) => ({
                    ...cur,
                    category: nextCategory,
                    categoryOtherLabel: nextOtherLabel,
                  }))
                }
              />
              <FormField
                id="assign-duration"
                label={t('assignTaskDialog.thoiLuongPhut')}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={form.duration}
                onChange={(event) => setField('duration', event.target.value)}
                error={errors.duration}
              />
              <div className="space-y-1">
                <FormField
                  id="assign-deadline"
                  label={t('assignTaskDialog.hanChotTuyChon')}
                  type="datetime-local"
                  value={form.deadline}
                  onChange={(event) => setField('deadline', event.target.value)}
                  error={errors.deadline}
                />
                <p className="text-xs text-muted-foreground">
                  {t('assignTaskDialog.theoMuiGioTimezone', { timeZone })}
                </p>
              </div>
            </div>

            <div className="space-y-1">
              {parents.state === 'ready' ? (
                <SelectField
                  id="assign-parent"
                  label={t('groupTaskHierarchy.parentField')}
                  value={form.parentTaskId ?? ''}
                  onChange={(value) => setField('parentTaskId', value)}
                >
                  <option value="">{t('groupTaskHierarchy.parentNone')}</option>
                  {parents.tasks.map((task) => (
                    <option key={task.id} value={String(task.id)}>
                      {task.title}
                    </option>
                  ))}
                </SelectField>
              ) : (
                <p role="status" className="text-xs text-muted-foreground">
                  {parents.state === 'loading'
                    ? t('groupTaskHierarchy.parentLoading')
                    : t('groupTaskHierarchy.parentLoadError')}
                </p>
              )}
              {parents.state === 'ready' && form.parentTaskId ? (
                <p className="text-xs text-muted-foreground">
                  {t('groupTaskHierarchy.parentHint')}
                </p>
              ) : null}
              {parents.state === 'ready' && parents.truncated && (
                <p className="text-xs text-muted-foreground">
                  {t('groupTaskHierarchy.parentTruncated')}
                </p>
              )}
            </div>

            <ReferenceLinksEditor
              idPrefix="assign-link"
              links={linkDrafts}
              rowErrors={errors.linkRows}
              listError={errors.referenceLinks}
              disabled={submitting}
              onChange={(nextLinks) => setField('referenceLinks', nextLinks)}
            />
          </fieldset>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={submitting}
              onClick={() => handleOpenChange(false)}
            >
              {t('assignTaskDialog.huy')}
            </Button>
            <Button
              type="submit"
              className="h-11"
              disabled={pendingWrite || submitting || refreshing || listPending}
            >
              <Send aria-hidden="true" />
              {pendingWrite || submitting
                ? t('assignTaskDialog.dangGiao')
                : unconfirmed
                  ? t('assignTaskDialog.guiLai')
                  : t('assignTaskDialog.giaoViec')}
            </Button>
          </div>
        </form>
      </div>
    </GroupDialog>
  )
}
