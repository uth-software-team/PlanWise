import i18n from 'i18next'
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
  {
    value: 1,
    get label() {
      return i18n.t('availabilityTypes.thuHai')
    },
    shortLabel: 'T2',
  },
  {
    value: 2,
    get label() {
      return i18n.t('availabilityTypes.thuBa')
    },
    shortLabel: 'T3',
  },
  {
    value: 3,
    get label() {
      return i18n.t('availabilityTypes.thuTu')
    },
    shortLabel: 'T4',
  },
  {
    value: 4,
    get label() {
      return i18n.t('availabilityTypes.thuNam')
    },
    shortLabel: 'T5',
  },
  {
    value: 5,
    get label() {
      return i18n.t('availabilityTypes.thuSau')
    },
    shortLabel: 'T6',
  },
  {
    value: 6,
    get label() {
      return i18n.t('availabilityTypes.thuBay')
    },
    shortLabel: 'T7',
  },
  {
    value: 7,
    get label() {
      return i18n.t('availabilityTypes.chuNhat')
    },
    shortLabel: 'CN',
  },
]

export function getDayOfWeekLabel(dayOfWeek: number): string {
  return (
    DAY_OF_WEEK_OPTIONS.find((item) => item.value === dayOfWeek)?.label ??
    i18n.t('availabilityTypes.ngayDayofweek', { dayOfWeek })
  )
}

export function getDayOfWeekShortLabel(dayOfWeek: number): string {
  return (
    DAY_OF_WEEK_OPTIONS.find((item) => item.value === dayOfWeek)?.shortLabel ?? `T${dayOfWeek + 1}`
  )
}

export const RECURRENCE_LABELS: Record<RecurrenceType, string> = {
  get WEEKLY() {
    return i18n.t('availabilityTypes.hangTuan')
  },
  get ONCE() {
    return i18n.t('availabilityTypes.motLan')
  },
  get CUSTOM() {
    return i18n.t('availabilityTypes.tuyChinh')
  },
}

export type RecurrenceUnit = NonNullable<Schemas['RecurrenceRule']['unit']>
export type MonthMode = NonNullable<Schemas['RecurrenceRule']['monthMode']>
export type EndMode = NonNullable<Schemas['RecurrenceRule']['endMode']>
export type EditScope = NonNullable<Schemas['FixedEventRequest']['scope']>

export interface RecurrenceRule {
  unit: RecurrenceUnit
  interval: number
  weekdays?: number[] | null
  monthMode?: MonthMode | null
  monthDay?: number | null
  nth?: number | null
  nthWeekday?: number | null
  endMode: EndMode
  until?: string | null
  count?: number | null
}

export interface OverlapCheck {
  checkedFrom: string
  checkedUntil: string
  overlappingOccurrences: number
}

export interface PreviewOccurrence {
  occurrenceKey: string
  startAt: string
  endAt: string
}

export interface FixedEventPreviewResponse {
  occurrences: PreviewOccurrence[]
  truncated: boolean
  droppedExceptions: number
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
    | 'timeZone'
    | 'location'
    | 'url'
    | 'rule'
    | 'overlapCheck'
    | 'droppedExceptions'
    | 'pastSeriesId'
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
  timeZone?: string | null
  location?: string | null
  url?: string | null
  rule?: RecurrenceRule | null
  overlapCheck?: OverlapCheck | null
  droppedExceptions?: number | null
  pastSeriesId?: number | null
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
  timeZone?: string | null
  location?: string | null
  url?: string | null
  rule?: RecurrenceRule | null
  scope?: EditScope | null
  occurrenceKey?: string | null
}
