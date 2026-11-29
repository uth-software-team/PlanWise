import type { FormEvent } from 'react'
import { Save, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormAlert } from '@/features/auth/components/FormField'

import { CATEGORY_OPTIONS, PRIORITY_OPTIONS, type DraftErrors, type DraftForm } from '../draft'
import { CONTROL_CLASS, describedBy } from '../fieldStyles'
import { Field } from './Field'

type TaskDraftFormProps = {
  /** 'ai' = filled from an AI draft; 'manual' = typed by the user (AI not used or unavailable). */
  source: 'ai' | 'manual'
  form: DraftForm
  errors: DraftErrors
  formError: string | null
  saving: boolean
  timeZone: string
  onChange: (form: DraftForm) => void
  onSubmit: () => void
  onCancel: () => void
}

/** Editable task draft. Nothing is saved until the user presses "Lưu công việc" (AI output is only a suggestion). */
export function TaskDraftForm({
  source,
  form,
  errors,
  formError,
  saving,
  timeZone,
  onChange,
  onSubmit,
  onCancel,
}: TaskDraftFormProps) {
  function set<K extends keyof DraftForm>(key: K, value: DraftForm[K]) {
    onChange({ ...form, [key]: value })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSubmit()
  }

  const durationHint = form.durationGuessed
    ? 'AI ước lượng thời lượng này vì câu của bạn không nêu rõ. Hãy kiểm tra lại.'
    : undefined
  const deadlineHint = `Theo múi giờ tài khoản: ${timeZone}. Để trống nếu không có hạn.`

  return (
    <form noValidate onSubmit={submit} aria-labelledby="draft-heading" className="space-y-5">
      <div>
        <h2 id="draft-heading" className="text-lg font-semibold text-foreground">
          {source === 'ai' ? 'Bản nháp từ AI' : 'Nhập công việc thủ công'}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {source === 'ai'
            ? 'Đây chỉ là gợi ý, chưa được lưu. Xem lại và sửa trước khi lưu.'
            : 'Điền thông tin công việc rồi lưu.'}
        </p>
      </div>

      <FormAlert message={formError} />

      <Field id="draft-title" label="Tiêu đề" error={errors.title}>
        <Input
          id="draft-title"
          className="h-11"
          value={form.title}
          maxLength={255}
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={describedBy('draft-title', undefined, errors.title)}
          onChange={(event) => set('title', event.target.value)}
        />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          id="draft-duration"
          label="Thời lượng (phút)"
          hint={durationHint}
          error={errors.durationMinutes}
        >
          <Input
            id="draft-duration"
            className="h-11"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={form.durationMinutes}
            aria-invalid={errors.durationMinutes ? true : undefined}
            aria-describedby={describedBy('draft-duration', durationHint, errors.durationMinutes)}
            onChange={(event) =>
              onChange({ ...form, durationMinutes: event.target.value, durationGuessed: false })
            }
          />
        </Field>

        <Field id="draft-deadline" label="Hạn chót" hint={deadlineHint} error={errors.deadline}>
          <Input
            id="draft-deadline"
            className="h-11"
            type="datetime-local"
            value={form.deadline}
            aria-invalid={errors.deadline ? true : undefined}
            aria-describedby={describedBy('draft-deadline', deadlineHint, errors.deadline)}
            onChange={(event) => set('deadline', event.target.value)}
          />
        </Field>

        <Field id="draft-priority" label="Mức ưu tiên" error={errors.priority}>
          <select
            id="draft-priority"
            className={`${CONTROL_CLASS} h-11`}
            value={form.priority}
            aria-invalid={errors.priority ? true : undefined}
            aria-describedby={describedBy('draft-priority', undefined, errors.priority)}
            onChange={(event) => set('priority', event.target.value as DraftForm['priority'])}
          >
            <option value="">Chọn mức ưu tiên</option>
            {PRIORITY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>

        <Field id="draft-category" label="Loại công việc" error={errors.category}>
          <select
            id="draft-category"
            className={`${CONTROL_CLASS} h-11`}
            value={form.category}
            aria-invalid={errors.category ? true : undefined}
            aria-describedby={describedBy('draft-category', undefined, errors.category)}
            onChange={(event) => set('category', event.target.value as DraftForm['category'])}
          >
            <option value="">Chọn loại công việc</option>
            {CATEGORY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <Field id="draft-description" label="Mô tả (không bắt buộc)" error={errors.description}>
        <textarea
          id="draft-description"
          className={`${CONTROL_CLASS} min-h-24`}
          value={form.description}
          aria-invalid={errors.description ? true : undefined}
          aria-describedby={describedBy('draft-description', undefined, errors.description)}
          onChange={(event) => set('description', event.target.value)}
        />
      </Field>

      <div className="flex flex-wrap justify-end gap-3">
        <Button
          type="button"
          variant="outline"
          className="h-11"
          onClick={onCancel}
          disabled={saving}
        >
          <X aria-hidden="true" />
          Huỷ
        </Button>
        <Button type="submit" className="h-11" disabled={saving}>
          <Save aria-hidden="true" />
          {saving ? 'Đang lưu…' : 'Lưu công việc'}
        </Button>
      </div>
    </form>
  )
}
