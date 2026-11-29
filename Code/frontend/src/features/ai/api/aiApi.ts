import type { components } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'

export type TaskDraft = components['schemas']['TaskDraftResponse']
export type TaskCreateRequest = components['schemas']['TaskCreateRequest']
export type TaskResponse = components['schemas']['TaskResponse']
export type TaskPriority = TaskCreateRequest['priority']
export type TaskCategory = TaskCreateRequest['category']

/** POST /v1/ai/tasks/parse: a draft only; the backend never saves a task here. 503 AI_UNAVAILABLE on AI failure. */
export function parseTask(text: string): Promise<TaskDraft> {
  return apiRequest<TaskDraft>('/ai/tasks/parse', {
    method: 'POST',
    body: JSON.stringify({ text }),
  })
}

/**
 * POST /v1/tasks (TaskApi), used to save a reviewed draft or a manual entry.
 * Temporary copy for FE-AI; move to `features/tasks` once the tasks UI (#60) is merged.
 */
export function createTask(body: TaskCreateRequest): Promise<TaskResponse> {
  return apiRequest<TaskResponse>('/tasks', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}
