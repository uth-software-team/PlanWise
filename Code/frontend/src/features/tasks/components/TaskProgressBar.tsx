import { useTranslation } from 'react-i18next'
import { progressText, progressWidth } from '../hierarchy'
import type { TaskProgress } from '../types'

/**
 * Subtask progress of a parent (completed over the children that are not cancelled; read-only, derived by the
 * backend). With every child cancelled there is no percent: the bar stays empty and the text shows "—".
 */
export function TaskProgressBar({ progress }: { progress: TaskProgress }) {
  const { t } = useTranslation()
  const text = progressText(progress)
  return (
    <div className="space-y-1">
      <div
        role="progressbar"
        aria-label={t('taskHierarchy.progressLabel')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.percent ?? undefined}
        aria-valuetext={text}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${progressWidth(progress)}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground">{text}</p>
    </div>
  )
}
