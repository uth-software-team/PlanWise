import { useTranslation } from 'react-i18next'
import { NativeSelect } from '@/components/ui/native-select'
import type { FormEvent } from 'react'
import { Save, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormAlert } from '@/features/auth/components/FormField'

import { CATEGORY_OPTIONS, PRIORITY_OPTIONS, type DraftErrors, type DraftForm } from '../draft'
import { Field, fieldDescribedBy } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'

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
  const { t } = useTranslation()
  function set<K extends keyof DraftForm>(key: K, value: DraftForm[K]) {
    onChange({ ...form, [key]: value })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSubmit()
  }

  const durationHint = form.durationGuessed ? t('taskDraftForm.aiUocLuongThoiLuong') : undefined
  const deadlineHint = t('taskDraftForm.theoMuiGioTaiKhoan', { timeZone })

  return (
    <form noValidate onSubmit={submit} aria-labelledby="draft-heading" className="space-y-5">
      <div>
        <h2 id="draft-heading" className="text-lg font-semibold text-foreground">
          {source === 'ai'
            ? t('taskDraftForm.banNhapTuAi')
            : t('taskDraftForm.nhapCongViecThuCong')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {source === 'ai'
            ? t('taskDraftForm.dayChiLaGoiY')
            : t('taskDraftForm.dienThongTinCongViec')}
        </p>
      </div>

      <FormAlert message={formError} />

      <Field id="draft-title" label={t('taskDraftForm.tieuDe')} error={errors.title}>
        <Input
          id="draft-title"
          className="h-11"
          value={form.title}
          maxLength={255}
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={fieldDescribedBy('draft-title', undefined, errors.title)}
          onChange={(event) => set('title', event.target.value)}
        />
      </Field>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field
          id="draft-duration"
          label={t('taskDraftForm.thoiLuongPhut')}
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
            aria-describedby={fieldDescribedBy(
              'draft-duration',
              durationHint,
              errors.durationMinutes,
            )}
            onChange={(event) =>
              onChange({ ...form, durationMinutes: event.target.value, durationGuessed: false })
            }
          />
        </Field>

        <Field
          id="draft-deadline"
          label={t('taskDraftForm.hanChot')}
          hint={deadlineHint}
          error={errors.deadline}
        >
          <Input
            id="draft-deadline"
            className="h-11"
            type="datetime-local"
            value={form.deadline}
            aria-invalid={errors.deadline ? true : undefined}
            aria-describedby={fieldDescribedBy('draft-deadline', deadlineHint, errors.deadline)}
            onChange={(event) => set('deadline', event.target.value)}
          />
        </Field>

        <Field id="draft-priority" label={t('taskDraftForm.mucUuTien')} error={errors.priority}>
          <NativeSelect
            id="draft-priority"
            value={form.priority}
            aria-invalid={errors.priority ? true : undefined}
            aria-describedby={fieldDescribedBy('draft-priority', undefined, errors.priority)}
            onChange={(event) => set('priority', event.target.value as DraftForm['priority'])}
          >
            <option value="">{t('taskDraftForm.chonMucUuTien')}</option>
            {PRIORITY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field id="draft-category" label={t('taskDraftForm.loaiCongViec')} error={errors.category}>
          <NativeSelect
            id="draft-category"
            value={form.category}
            aria-invalid={errors.category ? true : undefined}
            aria-describedby={fieldDescribedBy('draft-category', undefined, errors.category)}
            onChange={(event) => set('category', event.target.value as DraftForm['category'])}
          >
            <option value="">{t('taskDraftForm.chonLoaiCongViec')}</option>
            {CATEGORY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>

      <Field
        id="draft-description"
        label={t('taskDraftForm.moTaKhongBatBuoc')}
        error={errors.description}
      >
        <Textarea
          className="min-h-24"
          id="draft-description"
          value={form.description}
          aria-invalid={errors.description ? true : undefined}
          aria-describedby={fieldDescribedBy('draft-description', undefined, errors.description)}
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
          {t('taskDraftForm.huy')}
        </Button>
        <Button type="submit" className="h-11" disabled={saving}>
          <Save aria-hidden="true" />
          {saving ? t('taskDraftForm.dangLuu') : t('taskDraftForm.luuCongViec')}
        </Button>
      </div>
    </form>
  )
}
