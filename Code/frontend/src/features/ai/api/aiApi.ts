import type { components } from '@/api/schema'
import { apiRequest } from '@/lib/apiClient'

import type { AssistantChatRequest, AssistantChatResponse } from '../assistant'

export type TaskDraft = components['schemas']['TaskDraftResponse']
export type TaskCreateRequest = components['schemas']['TaskCreateRequest']
export type TaskResponse = components['schemas']['TaskResponse']
export type TaskPriority = TaskCreateRequest['priority']
export type TaskCategory = TaskCreateRequest['category']

/**
 * POST /v1/ai/assistant/chat (assistant phase 1): one read-only chat turn. 400 INVALID_INPUT (field `messages`: an
 * answer was changed or expired), 429 TOO_MANY_REQUESTS, 503 AI_UNAVAILABLE.
 */
export function sendAssistantMessage(body: AssistantChatRequest): Promise<AssistantChatResponse> {
  return apiRequest<AssistantChatResponse>('/ai/assistant/chat', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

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
