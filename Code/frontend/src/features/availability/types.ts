import type { components } from '@/api/schema'

type Schemas = components['schemas']
type SchemaRuleResponse = Schemas['AvailabilityRuleResponse']
type SchemaFixedEventResponse = Schemas['FixedEventResponse']

export type RecurrenceType = NonNullable<SchemaFixedEventResponse['recurrenceType']>

export const DAY_OF_WEEK_OPTIONS: ReadonlyArray<{
  value: number
  label: string
  shortLabel: string
}> = [
  { value: 1, label: 'Thứ Hai', shortLabel: 'T2' },
  { value: 2, label: 'Thứ Ba', shortLabel: 'T3' },
  { value: 3, label: 'Thứ Tư', shortLabel: 'T4' },
  { value: 4, label: 'Thứ Năm', shortLabel: 'T5' },
  { value: 5, label: 'Thứ Sáu', shortLabel: 'T6' },
  { value: 6, label: 'Thứ Bảy', shortLabel: 'T7' },
  { value: 7, label: 'Chủ Nhật', shortLabel: 'CN' },
]

export function getDayOfWeekLabel(dayOfWeek: number): string {
  return DAY_OF_WEEK_OPTIONS.find((item) => item.value === dayOfWeek)?.label ?? `Ngày ${dayOfWeek}`
}

export function getDayOfWeekShortLabel(dayOfWeek: number): string {
  return (
    DAY_OF_WEEK_OPTIONS.find((item) => item.value === dayOfWeek)?.shortLabel ?? `T${dayOfWeek + 1}`
  )
}

export const RECURRENCE_LABELS: Record<RecurrenceType, string> = {
  WEEKLY: 'Hàng tuần',
  ONCE: 'Một lần',
}

export type AvailabilityRuleResponse = Required<SchemaRuleResponse>

export type AvailabilityRuleRequest = Schemas['AvailabilityRuleRequest']

export type FixedEventResponse = Required<
  Omit<
    SchemaFixedEventResponse,
    | 'note'
    | 'dayOfWeek'
    | 'startTime'
    | 'endTime'
    | 'startAt'
    | 'endAt'
    | 'effectiveFrom'
    | 'effectiveUntil'
  >
> & {
  note: string | null
  dayOfWeek: number | null
  startTime: string | null
  endTime: string | null
  startAt: string | null
  endAt: string | null
  effectiveFrom: string | null
  effectiveUntil: string | null
}

export interface FixedEventRequest {
  title: string
  note: string | null
  recurrenceType: RecurrenceType
  dayOfWeek: number | null
  startTime: string | null
  endTime: string | null
  startAt: string | null
  endAt: string | null
  effectiveFrom: string | null
  effectiveUntil: string | null
}
