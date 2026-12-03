import { apiRequest } from '@/lib/apiClient'
import type {
  AvailabilityRuleRequest,
  AvailabilityRuleResponse,
  EditScope,
  FixedEventPreviewResponse,
  FixedEventRequest,
  FixedEventResponse,
} from '../types'

export function listAvailabilityRules(): Promise<AvailabilityRuleResponse[]> {
  return apiRequest<AvailabilityRuleResponse[]>('/availability-rules', {
    method: 'GET',
  })
}

export function createAvailabilityRule(
  payload: AvailabilityRuleRequest,
): Promise<AvailabilityRuleResponse> {
  return apiRequest<AvailabilityRuleResponse>('/availability-rules', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAvailabilityRule(
  ruleId: number,
  payload: AvailabilityRuleRequest,
): Promise<AvailabilityRuleResponse> {
  return apiRequest<AvailabilityRuleResponse>(`/availability-rules/${ruleId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deleteAvailabilityRule(ruleId: number): Promise<void> {
  return apiRequest<void>(`/availability-rules/${ruleId}`, {
    method: 'DELETE',
  })
}

export function listFixedEvents(): Promise<FixedEventResponse[]> {
  return apiRequest<FixedEventResponse[]>('/fixed-events', {
    method: 'GET',
  })
}

export function getFixedEvent(eventId: number): Promise<FixedEventResponse> {
  return apiRequest<FixedEventResponse>(`/fixed-events/${eventId}`, {
    method: 'GET',
  })
}

export function previewFixedEvent(
  payload: FixedEventRequest,
  options?: { fixedEventId?: number; limit?: number },
): Promise<FixedEventPreviewResponse> {
  const params = new URLSearchParams()
  if (options?.fixedEventId !== undefined) {
    params.set('fixedEventId', String(options.fixedEventId))
  }
  if (options?.limit !== undefined) {
    params.set('limit', String(options.limit))
  }
  const query = params.toString()
  return apiRequest<FixedEventPreviewResponse>(`/fixed-events/preview${query ? `?${query}` : ''}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function createFixedEvent(payload: FixedEventRequest): Promise<FixedEventResponse> {
  return apiRequest<FixedEventResponse>('/fixed-events', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateFixedEvent(
  eventId: number,
  payload: FixedEventRequest,
): Promise<FixedEventResponse> {
  return apiRequest<FixedEventResponse>(`/fixed-events/${eventId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deleteFixedEvent(
  eventId: number,
  options?: { scope?: EditScope; occurrenceKey?: string | null },
): Promise<void> {
  const params = new URLSearchParams()
  if (options?.scope) params.set('scope', options.scope)
  if (options?.occurrenceKey) params.set('occurrenceKey', options.occurrenceKey)
  const query = params.toString()
  return apiRequest<void>(`/fixed-events/${eventId}${query ? `?${query}` : ''}`, {
    method: 'DELETE',
  })
}
