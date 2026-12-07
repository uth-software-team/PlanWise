import i18n from 'i18next'
import type { components } from '@/api/schema'

import { codePointLength } from './draft'

export type AssistantChatRequest = components['schemas']['AssistantChatRequest']
export type AssistantChatResponse = components['schemas']['AssistantChatResponse']
export type AssistantMessage = components['schemas']['AssistantMessage']
export type AssistantContext = components['schemas']['AssistantContext']
export type AssistantDataRef = components['schemas']['AssistantDataRef']

/** Same limits as the backend (`AssistantLimits`), in Unicode code points. */
export const USER_TEXT_MAX = 1000
export const ADVICE_TEXT_MAX = 1500
export const MESSAGES_MAX = 20
export const TOTAL_TEXT_MAX = 12000

/** One line of the conversation on screen. Lives only in the page state (never stored). */
export type ChatEntry =
  | { id: number; role: 'user'; text: string }
  | {
      id: number
      role: 'assistant'
      kind: 'ADVICE'
      text: string
      issuedAt: string
      signature: string
    }
  /** DATA answers come from the user's own data: shown here, sent back only as `data` (never the text). */
  | { id: number; role: 'assistant'; kind: 'DATA'; text: string; data: AssistantDataRef }

/** Error shown before sending, or null when the question can be sent. */
export function questionError(text: string): string | null {
  if (text.trim() === '') return i18n.t('assistant.hayNhapCauHoi')
  if (codePointLength(text) > USER_TEXT_MAX)
    return i18n.t('assistant.toiDaUserTextMax', { USER_TEXT_MAX })
  return null
}

/** What the backend receives for one entry (DATA: the reference only; ADVICE: text with its signature). */
export function toWireMessage(entry: ChatEntry): AssistantMessage {
  if (entry.role === 'user') return { role: 'USER', text: entry.text }
  if (entry.kind === 'ADVICE') {
    return {
      role: 'ASSISTANT',
      kind: 'ADVICE',
      text: entry.text,
      issuedAt: entry.issuedAt,
      signature: entry.signature,
    }
  }
  return { role: 'ASSISTANT', kind: 'DATA', data: entry.data }
}

function sentLength(entry: ChatEntry): number {
  return entry.role === 'assistant' && entry.kind === 'DATA' ? 0 : codePointLength(entry.text)
}

/**
 * The history to send with a new question: whole question–answer pairs, oldest first. While the request would
 * exceed {@link MESSAGES_MAX} messages or {@link TOTAL_TEXT_MAX} code points, the oldest pair is dropped; a pair is
 * never split and the new question is always kept.
 */
export function trimHistory(history: readonly ChatEntry[], question: string): ChatEntry[] {
  const pairs: ChatEntry[][] = []
  for (const entry of history) {
    if (entry.role === 'user' || pairs.length === 0) pairs.push([entry])
    else pairs[pairs.length - 1].push(entry)
  }
  const questionLength = codePointLength(question)
  const size = () => pairs.reduce((sum, pair) => sum + pair.length, 0) + 1
  const total = () =>
    pairs.reduce((sum, pair) => sum + pair.reduce((s, e) => s + sentLength(e), 0), 0) +
    questionLength
  while (pairs.length > 0 && (size() > MESSAGES_MAX || total() > TOTAL_TEXT_MAX)) pairs.shift()
  return pairs.flat()
}

export function buildRequest(
  history: readonly ChatEntry[],
  question: string,
  context: AssistantContext | null,
): AssistantChatRequest {
  const messages = trimHistory(history, question).map(toWireMessage)
  messages.push({ role: 'USER', text: question })
  return context ? { messages, context } : { messages }
}

/** Turns the backend answer into an entry; null when it is not usable (missing fields). */
export function entryFromResponse(response: AssistantChatResponse, id: number): ChatEntry | null {
  const text = response.reply
  if (typeof text !== 'string' || text === '') return null
  if (response.kind === 'ADVICE') {
    if (!response.issuedAt || !response.signature) return null
    return {
      id,
      role: 'assistant',
      kind: 'ADVICE',
      text,
      issuedAt: response.issuedAt,
      signature: response.signature,
    }
  }
  if (response.kind === 'DATA' && response.data) {
    return { id, role: 'assistant', kind: 'DATA', text, data: response.data }
  }
  return null
}

/**
 * A 400 naming the conversation (`messages`, `messages[0].signature`, `context.taskIds`, …) means the stored history can
 * no longer be sent back (expired or changed answer): only a new conversation helps. The question itself is checked
 * before sending, so it is not the cause.
 */
export function isConversationRejected(fieldErrors: Record<string, string>): boolean {
  return Object.keys(fieldErrors).some(
    (field) =>
      field === 'messages' ||
      field.startsWith('messages[') ||
      field.startsWith('messages.') ||
      field === 'context' ||
      field.startsWith('context.'),
  )
}
