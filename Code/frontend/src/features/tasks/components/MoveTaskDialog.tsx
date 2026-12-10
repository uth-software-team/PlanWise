import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { GroupDialog } from '@/features/groups/components/GroupDialog'
import { getToken } from '@/lib/auth-token'
import { listTasks, moveTask } from '../api/taskApi'
import { taskErrorMessageOf } from '../errors'
import { moveCandidates } from '../hierarchy'
import type { TaskResponse } from '../types'

const ROOT = 'root'
const CANDIDATE_PAGE_SIZE = 100

interface MoveTaskDialogProps {
  task: TaskResponse | null
  focusFallback?: () => HTMLElement | null
  onClose: () => void
  /** Called with the moved task (new version, parent and ancestors) after a confirmed PATCH. */
  onMoved: (moved: TaskResponse) => Promise<void> | void
}

type Candidates =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; tasks: TaskResponse[]; truncated: boolean }

/**
 * PATCH /tasks/{id}/parent (PR-T03). Candidates are the first 100 personal tasks of every level; the backend refuses a
 * cycle, a frozen parent or a too deep tree with a 409 shown here. The request is sent once per click.
 */
export function MoveTaskDialog({ task, focusFallback, onClose, onMoved }: MoveTaskDialogProps) {
  const { t } = useTranslation()
  const [candidates, setCandidates] = useState<Candidates>({ state: 'loading' })
  const [target, setTarget] = useState<string>(ROOT)
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false)
  const [reloadKey, setReloadKey] = useState<number>(0)
  const taskId = task?.id ?? null
  const currentParent = task?.parentTaskId ?? null

  useEffect(() => {
    if (taskId === null) return
    let active = true
    const startToken = getToken()
    void Promise.resolve().then(() => {
      if (!active) return
      setCandidates({ state: 'loading' })
      setTarget(currentParent === null ? ROOT : String(currentParent))
      setError(null)
    })
    listTasks({ page: 0, size: CANDIDATE_PAGE_SIZE })
      .then((page) => {
        if (!active || getToken() !== startToken) return
        setCandidates({
          state: 'ready',
          tasks: moveCandidates(page.content, { id: taskId }),
          truncated: page.totalElements > page.content.length,
        })
      })
      .catch((err: unknown) => {
        if (!active || getToken() !== startToken) return
        setCandidates({ state: 'error', message: taskErrorMessageOf(err) })
      })
    return () => {
      active = false
    }
  }, [taskId, currentParent, reloadKey])

  async function submit() {
    if (!task || isSubmitting) return
    const parentTaskId = target === ROOT ? null : Number(target)
    if (parentTaskId === task.parentTaskId) {
      setError(t('taskHierarchy.moveUnchanged'))
      return
    }
    const startToken = getToken()
    setIsSubmitting(true)
    setError(null)
    try {
      const moved = await moveTask(task.id, { parentTaskId, version: task.version })
      if (getToken() !== startToken) return
      await onMoved(moved)
    } catch (err) {
      if (getToken() !== startToken) return
      setError(taskErrorMessageOf(err))
    } finally {
      if (getToken() === startToken) setIsSubmitting(false)
    }
  }

  return (
    <GroupDialog
      open={task !== null}
      onOpenChange={(open) => {
        if (!open && !isSubmitting) onClose()
      }}
      title={task ? t('taskHierarchy.moveTitle', { title: task.title }) : ''}
      description={t('taskHierarchy.moveDescription')}
      focusFallback={focusFallback}
    >
      {task && (
        <div className="space-y-4">
          {candidates.state === 'loading' && (
            <p role="status" className="text-sm text-muted-foreground">
              {t('taskHierarchy.moveLoading')}
            </p>
          )}
          {candidates.state === 'error' && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-destructive">
                {t('taskHierarchy.moveLoadError')} {candidates.message}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setReloadKey((k) => k + 1)}
              >
                {t('taskHierarchy.retry')}
              </Button>
            </div>
          )}
          {candidates.state === 'ready' && (
            <div className="space-y-1.5">
              <Label htmlFor="move-task-target">{t('taskHierarchy.moveTarget')}</Label>
              <NativeSelect
                id="move-task-target"
                value={target}
                disabled={isSubmitting}
                onChange={(e) => {
                  setTarget(e.target.value)
                  setError(null)
                }}
              >
                <option value={ROOT}>{t('taskHierarchy.moveToRoot')}</option>
                {candidates.tasks.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.title}
                  </option>
                ))}
              </NativeSelect>
              {candidates.truncated && (
                <p className="text-xs text-muted-foreground">{t('taskHierarchy.moveTruncated')}</p>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSubmitting}
              onClick={onClose}
            >
              {t('taskHierarchy.cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isSubmitting || candidates.state !== 'ready'}
              onClick={() => void submit()}
            >
              {isSubmitting ? t('taskHierarchy.moveSubmitting') : t('taskHierarchy.moveSubmit')}
            </Button>
          </div>
        </div>
      )}
    </GroupDialog>
  )
}
