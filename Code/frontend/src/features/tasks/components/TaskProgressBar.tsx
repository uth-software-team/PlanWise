import { useTranslation } from 'react-i18next'
import { progressText } from '../hierarchy'
import type { TaskProgress } from '../types'

/** Subtask progress of a parent (completed children over all live children; read-only, derived by the backend). */
export function TaskProgressBar({ progress }: { progress: TaskProgress }) {
  const { t } = useTranslation()
  const percent = Math.max(0, Math.min(100, progress.percent))
  return (
    <div className="space-y-1">
      <div
        role="progressbar"
        aria-label={t('taskHierarchy.progressLabel')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={progressText(progress)}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">
        {progressText(progress)}
        {progress.cancelled > 0 &&
          ` · ${t('taskHierarchy.progressCancelled', { count: progress.cancelled })}`}
      </p>
    </div>
  )
}
