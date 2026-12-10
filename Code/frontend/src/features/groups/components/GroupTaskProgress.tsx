import { useTranslation } from 'react-i18next'

import type { GroupTaskProgress as Progress } from '../api/groupTasksApi'
import { progressWidth } from '@/features/tasks/hierarchy'

import { progressLine } from '../groupTaskHierarchy'

/** Subtask progress of a group parent task, as sent by the backend (read-only). */
export function GroupTaskProgress({ progress }: { progress: Progress }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1">
      <div
        role="progressbar"
        aria-label={t('groupTaskHierarchy.progressLabel')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.percent ?? undefined}
        aria-valuetext={progressLine(progress)}
        className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${progressWidth(progress)}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground">{progressLine(progress)}</p>
    </div>
  )
}
