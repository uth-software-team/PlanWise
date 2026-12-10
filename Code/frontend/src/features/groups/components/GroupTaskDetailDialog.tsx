import { useTranslation } from 'react-i18next'
import { NativeSelect } from '@/components/ui/native-select'
import { useState, type FormEvent, type ReactNode } from 'react'
import { CalendarClock, Clock, Pencil, RefreshCw, Save, Tag, UserRound } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { FormAlert } from '@/features/auth/components/FormField'
import { PriorityBadge, StatusBadge } from '@/features/tasks/components/TaskBadges'
import { deadlineFromInput, deadlineToInput, formatTaskDateTime } from '@/features/tasks/taskTime'
import { PRIORITY_LABELS, TASK_PRIORITIES } from '@/features/tasks/types'
import { ApiError } from '@/lib/apiClient'
import { cn } from '@/lib/utils'

import type { GroupTask, GroupTaskDetail, GroupTaskUpdateRequest } from '../api/groupTasksApi'
import { parentLine } from '../groupTaskHierarchy'
import { GroupTaskProgress } from './GroupTaskProgress'
import {
  buildGroupTaskUpdate,
  codePointCount,
  formatTaskCategory,
  GROUP_TASK_DESCRIPTION_MAX,
  GROUP_TASK_TITLE_MAX,
  type GroupTaskEditDraft,
  type GroupTaskEditErrors,
  type LinkRowError,
} from '../groupTaskContent'
import {
  assignmentStatusLabel,
  groupTaskErrorOf,
  groupTaskUpdateErrorOf,
  unassignedLabel,
} from '../groupTaskLabels'
import {
  closeTaskDetail,
  fetchLatestTaskDetail,
  reloadTaskDetail,
  saveTaskDetail,
  type GroupTasksDetailState,
  type SaveDetailResult,
} from '../groupTasksStore'
import { CategoryCombobox } from './CategoryCombobox'
import { GroupDialog } from './GroupDialog'
import { ReferenceLinksEditor, ReferenceLinksList } from './ReferenceLinksEditor'

type Props = {
  detail: GroupTasksDetailState
  /** Account IANA zone used to show and parse the deadline. */
  timeZone: string
  /** True when the current signed-in user is the group's ACTIVE LEADER. */
  canEdit?: boolean
  focusFallback?: () => HTMLElement | null
  onClose?: () => void
  /** Custom close handler when the dialog is driven by a store other than `groupTasksStore`. */
  onRequestClose?: () => void
  onReload?: () => void
  onSave?: (taskId: number, body: GroupTaskUpdateRequest) => Promise<SaveDetailResult>
  onLoadLatest?: (taskId: number) => Promise<GroupTaskDetail | null>
  onTaskUpdated?: (task: GroupTaskDetail) => void
  /** Optional alert shown above the read-only detail (e.g. STALE_VERSION notice before re-accept). */
  detailNotice?: string | null
  /** Optional action buttons rendered in the read-only footer (e.g. Accept / Decline in inbox). */
  footerActions?: (task: GroupTaskDetail) => ReactNode
  /** Tasks of the loaded list page, used to name the parent task (else its id is shown). */
  tasksOnPage?: readonly GroupTask[]
}

function draftFromDetail(task: GroupTaskDetail, timeZone: string): GroupTaskEditDraft {
  return {
    title: task.title,
    description: task.description,
    priority: task.priority,
    category: task.category ?? '',
    categoryOtherLabel: task.categoryOtherLabel ?? '',
    duration: String(task.estimatedDurationMinutes),
    deadline: deadlineToInput(task.deadline, timeZone),
    referenceLinks: task.referenceLinks.map((link) => ({
      url: link.url ?? '',
      label: link.label ?? '',
    })),
  }
}

function serverUpdateFieldErrors(error: unknown): GroupTaskEditErrors {
  if (!(error instanceof ApiError)) return {}
  const errors: GroupTaskEditErrors = {}
  const linkRows: Record<number, LinkRowError> = {}
  for (const [key, msg] of Object.entries(error.fieldErrors)) {
    const linkMatch = /^referenceLinks\[(\d+)\]\.(url|label)$/.exec(key)
    if (linkMatch) {
      const idx = Number(linkMatch[1])
      linkRows[idx] = { ...linkRows[idx], [linkMatch[2]]: msg }
      continue
    }
    if (key === 'title') errors.title = msg
    else if (key === 'description') errors.description = msg
    else if (key === 'priority') errors.priority = msg
    else if (key === 'category') errors.category = msg
    else if (key === 'categoryOtherLabel') errors.categoryOtherLabel = msg
    else if (key === 'estimatedDurationMinutes') errors.duration = msg
    else if (key === 'deadline') errors.deadline = msg
    else if (key === 'referenceLinks') errors.referenceLinks = msg
  }
  if (Object.keys(linkRows).length > 0) errors.linkRows = linkRows
  return errors
}

/**
 * Shared Group Task detail (WP-2b + WP-5) and Leader edit dialog.
 * Description is always rendered as plain text and reference links are restricted to http(s).
 */
export function GroupTaskDetailDialog({
  detail,
  timeZone,
  canEdit = false,
  focusFallback,
  onClose,
  onRequestClose,
  onReload = reloadTaskDetail,
  onSave = saveTaskDetail,
  onLoadLatest = fetchLatestTaskDetail,
  onTaskUpdated,
  detailNotice,
  footerActions,
  tasksOnPage = [],
}: Props) {
  const { t } = useTranslation()
  const task = detail.status === 'ready' ? detail.task : null
  const open = detail.status !== 'closed'

  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<GroupTaskEditDraft | null>(null)
  const [errors, setErrors] = useState<GroupTaskEditErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saveNotice, setSaveNotice] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [staleConflict, setStaleConflict] = useState(false)
  const [loadingLatest, setLoadingLatest] = useState(false)
  const [comparedLatest, setComparedLatest] = useState<GroupTaskDetail | null>(null)

  const currentTaskId = detail.status === 'closed' ? null : detail.taskId
  const [trackedTaskId, setTrackedTaskId] = useState<number | null>(currentTaskId)
  if (currentTaskId !== trackedTaskId) {
    setTrackedTaskId(currentTaskId)
    setEditing(false)
    setDraft(null)
    setErrors({})
    setFormError(null)
    setSaveNotice(null)
    setStaleConflict(false)
    setComparedLatest(null)
  }

  function handleClose() {
    if (submitting || loadingLatest) return
    setEditing(false)
    setDraft(null)
    setErrors({})
    setFormError(null)
    setSaveNotice(null)
    setStaleConflict(false)
    setComparedLatest(null)
    if (onRequestClose) {
      onRequestClose()
    } else {
      closeTaskDetail()
    }
    onClose?.()
  }

  function startEdit() {
    if (!task) return
    setDraft(draftFromDetail(task, timeZone))
    setErrors({})
    setFormError(null)
    setSaveNotice(null)
    setStaleConflict(false)
    setComparedLatest(null)
    setEditing(true)
  }

  function cancelEdit() {
    if (submitting || loadingLatest) return
    setEditing(false)
    setDraft(null)
    setErrors({})
    setFormError(null)
    setStaleConflict(false)
    setComparedLatest(null)
  }

  async function handleLoadLatestForCompare() {
    if (!task || loadingLatest || submitting) return
    setLoadingLatest(true)
    setFormError(null)
    try {
      const latest = await onLoadLatest(task.id)
      if (!latest) {
        setFormError(t('groupTaskDetailDialog.khongTaiDuocPhienBan'))
        return
      }
      // Keep the user's draft intact and expose the fresh server state for comparison.
      setComparedLatest(latest)
      setStaleConflict(false)
    } catch (error) {
      setFormError(groupTaskErrorOf(error, 'detail'))
    } finally {
      setLoadingLatest(false)
    }
  }

  async function handleSubmitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!task || !draft || submitting || loadingLatest) return
    setFormError(null)
    setErrors({})

    const built = buildGroupTaskUpdate(
      draft,
      {
        taskVersion: task.taskVersion,
        description: task.description,
        category: task.category,
        categoryOtherLabel: task.categoryOtherLabel,
      },
      (local) => deadlineFromInput(local, timeZone),
    )
    if (!built.ok) {
      setErrors(built.errors)
      return
    }

    setSubmitting(true)
    let result: SaveDetailResult
    try {
      result = await onSave(task.id, built.payload)
    } finally {
      setSubmitting(false)
    }

    if (result.status === 'stale') return
    if (result.status === 'ok') {
      setEditing(false)
      setDraft(null)
      setStaleConflict(false)
      setComparedLatest(null)
      setSaveNotice(t('groupTaskDetailDialog.daLuuCapNhatCong'))
      onTaskUpdated?.(result.task)
      return
    }
    if (result.status === 'stale-version') {
      // Preserve draft; ask the user to load and compare the latest version before saving again.
      setStaleConflict(true)
      setComparedLatest(null)
      setFormError(groupTaskUpdateErrorOf(result.error))
      return
    }
    setErrors(serverUpdateFieldErrors(result.error))
    setFormError(groupTaskUpdateErrorOf(result.error))
  }

  const editable =
    canEdit &&
    task !== null &&
    task.status !== 'COMPLETED' &&
    task.status !== 'CANCELLED' &&
    task.taskVersion !== null

  return (
    <GroupDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose()
      }}
      title={
        task
          ? editing
            ? t('groupTaskDetailDialog.chinhSuaTasktitle', { taskTitle: task.title })
            : task.title
          : t('groupTaskDetailDialog.chiTietCongViec')
      }
      description={
        task
          ? `${t('groupTaskDetailDialog.taskCode', { id: task.id })}${task.taskVersion !== null ? ` · ${t('groupTaskDetailDialog.version', { version: task.taskVersion })}` : ''}`
          : undefined
      }
      focusFallback={focusFallback}
    >
      {detail.status === 'loading' && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('groupTaskDetailDialog.dangTaiChiTietCong')}
        </p>
      )}

      {detail.status === 'error' && (
        <div role="alert" className="space-y-3">
          <p className="text-sm text-destructive">{groupTaskErrorOf(detail.error, 'detail')}</p>
          {detail.code === 'OTHER' && (
            <Button type="button" variant="outline" className="h-11" onClick={onReload}>
              <RefreshCw aria-hidden="true" />
              {t('groupTaskDetailDialog.thuLai')}
            </Button>
          )}
        </div>
      )}

      {task && !editing && (
        <div className="max-h-[75vh] space-y-4 overflow-y-auto pr-1">
          {detailNotice && (
            <div
              role="alert"
              className="rounded-md border border-warning-border bg-warning-soft px-3 py-2 text-sm text-warning-soft-foreground"
            >
              {detailNotice}
            </div>
          )}
          {saveNotice && (
            <p
              role="status"
              aria-live="polite"
              className="rounded-md border border-success-border bg-success-soft px-3 py-2 text-sm text-success-soft-foreground"
            >
              {saveNotice}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={task.status} />
            <PriorityBadge priority={task.priority} />
            <Badge variant="neutral" className="inline-flex items-center gap-1 font-medium">
              <Tag aria-hidden="true" className="h-3.5 w-3.5" />
              {formatTaskCategory(task.category ?? undefined, task.categoryOtherLabel)}
            </Badge>
          </div>

          {task.parentTaskId !== null && (
            <p className="text-sm wrap-anywhere text-muted-foreground">
              {parentLine(task, tasksOnPage)}
            </p>
          )}

          {task.progress && (
            <div className="space-y-1.5 rounded-md border border-border p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t('groupTaskHierarchy.progressLabel')}
              </p>
              <GroupTaskProgress progress={task.progress} />
              {task.status !== 'COMPLETED' && task.status !== 'CANCELLED' && (
                <p className="text-xs text-muted-foreground">
                  {task.progress.completionEligible
                    ? t('groupTaskHierarchy.eligibleHint')
                    : t('groupTaskHierarchy.notEligibleHint')}
                </p>
              )}
            </div>
          )}

          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t('groupTaskDetailDialog.moTa')}
            </p>
            <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-3 text-sm text-foreground">
              {task.description && task.description.trim()
                ? task.description
                : t('groupTaskDetailDialog.khongCoMoTaChi')}
            </p>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t('groupTaskDetailDialog.lienKetThamKhao')}
            </p>
            <div className="rounded-md border border-border bg-muted/20 p-3">
              <ReferenceLinksList links={task.referenceLinks} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-start gap-2.5 rounded-md border border-border p-3">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="text-sm">
                <p className="text-xs text-muted-foreground">
                  {t('groupTaskDetailDialog.hanChot')}
                </p>
                <p className="font-medium text-foreground">
                  {formatTaskDateTime(
                    task.deadline,
                    timeZone,
                    t('groupTaskDetailDialog.khongDatHanChot'),
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('groupTaskDetailDialog.muiGioTimezone', { timeZone })}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-md border border-border p-3">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="text-sm">
                <p className="text-xs text-muted-foreground">
                  {t('groupTaskDetailDialog.thoiLuongUocTinh')}
                </p>
                <p className="font-medium text-foreground">
                  {t('groupTaskDetailDialog.taskestimateddurationminutesPhut', {
                    taskEstimatedDurationMinutes: task.estimatedDurationMinutes,
                  })}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-md border border-border p-3">
            <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <div className="text-sm">
              <p className="text-xs text-muted-foreground">
                {t('groupTaskDetailDialog.nguoiThucHien')}
              </p>
              {task.assignee ? (
                <p className="font-medium text-foreground">
                  {task.assignee.displayName}{' '}
                  <span className="font-normal text-muted-foreground">
                    ({assignmentStatusLabel(task.assignee.assignmentStatus)})
                  </span>
                </p>
              ) : (
                <p className="font-medium text-foreground">{unassignedLabel()}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" className="h-11" onClick={handleClose}>
              {t('groupTaskDetailDialog.dong')}
            </Button>
            {footerActions?.(task)}
            {editable && (
              <Button type="button" className="h-11" onClick={startEdit}>
                <Pencil aria-hidden="true" />
                {t('groupTaskDetailDialog.chinhSua')}
              </Button>
            )}
          </div>
        </div>
      )}

      {task && editing && draft && (
        <div className="max-h-[75vh] overflow-y-auto pr-1">
          <form noValidate onSubmit={(event) => void handleSubmitEdit(event)} className="space-y-4">
            <FormAlert message={formError} />

            {staleConflict && (
              <div
                role="alert"
                className="space-y-2 rounded-md border border-warning-border bg-warning-soft p-3 text-sm text-warning-soft-foreground"
              >
                <p>{t('groupTaskDetailDialog.banNhapCuaBanVan')}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadingLatest || submitting}
                  onClick={() => void handleLoadLatestForCompare()}
                >
                  <RefreshCw
                    aria-hidden="true"
                    className={loadingLatest ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
                  />
                  {loadingLatest
                    ? t('groupTaskDetailDialog.dangTaiBanMoiNhat')
                    : t('groupTaskDetailDialog.taiBanMoiNhatDe')}
                </Button>
              </div>
            )}

            {comparedLatest && (
              <div
                role="region"
                aria-label={t('groupTaskDetailDialog.soSanhVoiPhienBan')}
                className="space-y-2 rounded-md border border-border bg-muted/40 p-3 text-xs text-foreground"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {t('groupTaskDetailDialog.latestOnServer', {
                      version: comparedLatest.taskVersion ?? '—',
                    })}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setDraft(draftFromDetail(comparedLatest, timeZone))
                      setErrors({})
                      setFormError(null)
                    }}
                  >
                    {t('groupTaskDetailDialog.apDungBanMoiNhat')}
                  </Button>
                </div>
                <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">
                      {t('groupTaskDetailDialog.tieuDeMoiNhat')}
                    </dt>
                    <dd className="font-medium break-words">{comparedLatest.title}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {t('groupTaskDetailDialog.loaiAmpUuTien')}
                    </dt>
                    <dd className="font-medium">
                      {formatTaskCategory(
                        comparedLatest.category ?? undefined,
                        comparedLatest.categoryOtherLabel,
                      )}{' '}
                      · {PRIORITY_LABELS[comparedLatest.priority]}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {t('groupTaskDetailDialog.hanChotAmpThoiLuong')}
                    </dt>
                    <dd className="font-medium">
                      {formatTaskDateTime(
                        comparedLatest.deadline,
                        timeZone,
                        t('groupTaskDetailDialog.khongDatHanChot'),
                      )}{' '}
                      {t('groupTaskDetailDialog.comparedlatestestimateddurationminutesPhut', {
                        comparedLatestEstimatedDurationMinutes:
                          comparedLatest.estimatedDurationMinutes,
                      })}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {t('groupTaskDetailDialog.lienKetThamKhao')}
                    </dt>
                    <dd className="font-medium">
                      {t('groupTaskDetailDialog.comparedlatestreferencelinksLienKet', {
                        comparedLatestReferenceLinks: comparedLatest.referenceLinks.length,
                      })}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-muted-foreground">
                      {t('groupTaskDetailDialog.moTaMoiNhat')}
                    </dt>
                    <dd className="whitespace-pre-wrap break-words rounded border border-border bg-background p-2">
                      {comparedLatest.description.trim()
                        ? comparedLatest.description
                        : t('groupTaskDetailDialog.khongCoMoTa')}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            <fieldset disabled={submitting} className="m-0 min-w-0 space-y-4 border-0 p-0">
              <div className="space-y-1.5">
                <Label htmlFor="gt-edit-title">{t('groupTaskDetailDialog.tieuDe')}</Label>
                <Input
                  id="gt-edit-title"
                  value={draft.title}
                  maxLength={GROUP_TASK_TITLE_MAX}
                  aria-invalid={errors.title ? true : undefined}
                  onChange={(event) =>
                    setDraft((cur) => (cur ? { ...cur, title: event.target.value } : cur))
                  }
                />
                {errors.title && <p className="text-xs text-destructive">{errors.title}</p>}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="gt-edit-description">{t('groupTaskDetailDialog.moTa')}</Label>
                  <span className="text-xs text-muted-foreground">
                    {codePointCount(draft.description.trim())}/{GROUP_TASK_DESCRIPTION_MAX}
                  </span>
                </div>
                <textarea
                  id="gt-edit-description"
                  rows={4}
                  value={draft.description}
                  aria-invalid={errors.description ? true : undefined}
                  onChange={(event) =>
                    setDraft((cur) => (cur ? { ...cur, description: event.target.value } : cur))
                  }
                  className={cn(
                    'w-full rounded-md border border-muted-foreground/70 bg-background p-3 text-sm text-foreground outline-none',
                    'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring',
                    errors.description && 'border-destructive',
                  )}
                />
                {errors.description && (
                  <p className="text-xs text-destructive">{errors.description}</p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="gt-edit-priority">{t('groupTaskDetailDialog.mucUuTien')}</Label>
                  <NativeSelect
                    id="gt-edit-priority"
                    value={draft.priority}
                    onChange={(event) =>
                      setDraft((cur) => (cur ? { ...cur, priority: event.target.value } : cur))
                    }
                  >
                    {TASK_PRIORITIES.map((priority) => (
                      <option key={priority} value={priority}>
                        {PRIORITY_LABELS[priority]}
                      </option>
                    ))}
                  </NativeSelect>
                  {errors.priority && <p className="text-xs text-destructive">{errors.priority}</p>}
                </div>

                <CategoryCombobox
                  id="gt-edit-category"
                  category={draft.category}
                  categoryOtherLabel={draft.categoryOtherLabel}
                  legacyOtherWithoutLabel={
                    task.category === 'OTHER' && !task.categoryOtherLabel?.trim()
                  }
                  categoryError={errors.category}
                  otherLabelError={errors.categoryOtherLabel}
                  onChange={(nextCategory, nextOtherLabel) =>
                    setDraft((cur) =>
                      cur
                        ? {
                            ...cur,
                            category: nextCategory,
                            categoryOtherLabel: nextOtherLabel,
                          }
                        : cur,
                    )
                  }
                />

                <div className="space-y-1.5">
                  <Label htmlFor="gt-edit-duration">
                    {t('groupTaskDetailDialog.thoiLuongPhut')}
                  </Label>
                  <Input
                    id="gt-edit-duration"
                    type="number"
                    min={1}
                    step={1}
                    value={draft.duration}
                    aria-invalid={errors.duration ? true : undefined}
                    onChange={(event) =>
                      setDraft((cur) => (cur ? { ...cur, duration: event.target.value } : cur))
                    }
                  />
                  {errors.duration && <p className="text-xs text-destructive">{errors.duration}</p>}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="gt-edit-deadline">
                    {t('groupTaskDetailDialog.hanChotTuyChon')}
                  </Label>
                  <Input
                    id="gt-edit-deadline"
                    type="datetime-local"
                    value={draft.deadline}
                    aria-invalid={errors.deadline ? true : undefined}
                    onChange={(event) =>
                      setDraft((cur) => (cur ? { ...cur, deadline: event.target.value } : cur))
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    {t('groupTaskDetailDialog.theoMuiGioTimezone', { timeZone })}
                  </p>
                  {errors.deadline && <p className="text-xs text-destructive">{errors.deadline}</p>}
                </div>
              </div>

              <ReferenceLinksEditor
                idPrefix="gt-edit-link"
                links={draft.referenceLinks}
                rowErrors={errors.linkRows}
                listError={errors.referenceLinks}
                onChange={(nextLinks) =>
                  setDraft((cur) => (cur ? { ...cur, referenceLinks: nextLinks } : cur))
                }
              />
            </fieldset>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                className="h-11"
                disabled={submitting || loadingLatest}
                onClick={cancelEdit}
              >
                {t('groupTaskDetailDialog.huyChinhSua')}
              </Button>
              <Button
                type="submit"
                className="h-11"
                disabled={submitting || loadingLatest || staleConflict}
              >
                <Save aria-hidden="true" />
                {submitting
                  ? t('groupTaskDetailDialog.dangLuu')
                  : t('groupTaskDetailDialog.luuThayDoi')}
              </Button>
            </div>
          </form>
        </div>
      )}
    </GroupDialog>
  )
}
