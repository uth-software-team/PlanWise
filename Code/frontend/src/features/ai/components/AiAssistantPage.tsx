import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { CheckCircle2, PencilLine, RefreshCw, Sparkles, WandSparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { reloadCurrentUser, useCurrentUser } from '@/features/auth/session'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'
import { isValidTimeZone } from '@/lib/zoned-time'

import { createTask, parseTask } from '../api/aiApi'
import {
  codePointLength,
  createRequestGuard,
  DEFAULT_TIME_ZONE,
  draftErrorsFrom,
  EMPTY_FORM,
  formFromDraft,
  MAX_PARSE_CODE_POINTS,
  parseTextError,
  validateForm,
  type DraftErrors,
  type DraftForm,
} from '../draft'
import { CONTROL_CLASS, describedBy } from '../fieldStyles'
import { TaskDraftForm } from './TaskDraftForm'

type ParseState =
  | { status: 'idle' }
  | { status: 'parsing' }
  | { status: 'error'; message: string; aiUnavailable: boolean }

type Editor = {
  source: 'ai' | 'manual'
  form: DraftForm
  errors: DraftErrors
  formError: string | null
  saving: boolean
}

const EXAMPLE = 'Ôn thi Cơ sở dữ liệu 3 tiếng trước thứ Sáu tuần sau, ưu tiên cao'

function requestErrorMessage(error: unknown, action: string): string {
  if (error instanceof ApiError) return `${action} (${error.code}). Hãy thử lại.`
  return 'Không kết nối được máy chủ. Hãy kiểm tra mạng và thử lại.'
}

/**
 * "Trợ lý AI" (FE-AI, flow 5): free text → POST /v1/ai/tasks/parse → editable draft → POST /v1/tasks.
 * MVP layout (TV1, 2026-11-29): one-shot parse, not the chat of the team design. AI output is a suggestion
 * only; on AI failure the text is kept and the task can be entered by hand.
 */
export function AiAssistantPage() {
  const { t } = useTranslation()
  const token = useSyncExternalStore(subscribeToken, getToken)
  const current = useCurrentUser()
  const [parseGuard] = useState(createRequestGuard)
  const [saveGuard] = useState(createRequestGuard)

  const [text, setText] = useState('')
  const [textError, setTextError] = useState<string | null>(null)
  const [parse, setParse] = useState<ParseState>({ status: 'idle' })
  const [editor, setEditor] = useState<Editor | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)

  // Another account (or sign-out) never sees this page's text, draft or late results.
  const [shownToken, setShownToken] = useState(token)
  if (shownToken !== token) {
    setShownToken(token)
    setText('')
    setTextError(null)
    setParse({ status: 'idle' })
    setEditor(null)
    setSaved(null)
  }

  useEffect(
    () => () => {
      parseGuard.cancel()
      saveGuard.cancel()
    },
    [parseGuard, saveGuard],
  )

  const accountZone = current.status === 'ready' ? current.user.timezone : undefined
  const timeZone = accountZone && isValidTimeZone(accountZone) ? accountZone : DEFAULT_TIME_ZONE
  const accountReady = current.status === 'ready'
  const parsing = parse.status === 'parsing'
  // While a save is in flight, no new parse or manual form: its result would be dropped though the task exists.
  const saving = editor?.saving === true
  const length = codePointLength(text)

  function openEditor(source: Editor['source'], form: DraftForm) {
    setEditor({ source, form, errors: {}, formError: null, saving: false })
  }

  async function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const error = parseTextError(text)
    if (error) {
      setTextError(error)
      textRef.current?.focus()
      return
    }
    setTextError(null)
    setSaved(null)
    saveGuard.cancel()
    const ticket = parseGuard.begin()
    setParse({ status: 'parsing' })
    try {
      const draft = await parseTask(text)
      if (!parseGuard.isCurrent(ticket)) return
      setParse({ status: 'idle' })
      openEditor('ai', formFromDraft(draft, timeZone))
    } catch (err) {
      if (!parseGuard.isCurrent(ticket)) return
      if (err instanceof ApiError && err.status === 400) {
        setParse({ status: 'idle' })
        setTextError(err.fieldErrors.text ?? err.message)
        textRef.current?.focus()
      } else if (err instanceof ApiError && err.status === 503) {
        setParse({
          status: 'error',
          aiUnavailable: true,
          message:
            'AI tạm thời không dùng được. Nội dung bạn nhập vẫn được giữ; bạn có thể thử lại sau hoặc nhập công việc thủ công.',
        })
      } else if (err instanceof ApiError && err.status === 429) {
        setParse({
          status: 'error',
          aiUnavailable: true,
          message:
            'Bạn đã dùng AI quá nhiều lần trong thời gian ngắn. Nội dung bạn nhập vẫn được giữ; hãy thử lại sau hoặc nhập công việc thủ công.',
        })
      } else if (err instanceof ApiError && err.status === 401) {
        // The API client ended the session; the route guard goes to /login.
        setParse({ status: 'idle' })
      } else {
        setParse({
          status: 'error',
          aiUnavailable: false,
          message: requestErrorMessage(err, 'Không phân tích được'),
        })
      }
    }
  }

  async function save() {
    if (!editor || editor.saving) return
    const result = validateForm(editor.form, timeZone)
    if (!result.ok) {
      setEditor({ ...editor, errors: result.errors, formError: null })
      return
    }
    const ticket = saveGuard.begin()
    setEditor({ ...editor, errors: {}, formError: null, saving: true })
    try {
      const task = await createTask(result.request)
      if (!saveGuard.isCurrent(ticket)) return
      setEditor(null)
      setText('')
      setParse({ status: 'idle' })
      setSaved(`Đã lưu công việc “${task.title ?? result.request.title}”.`)
    } catch (err) {
      if (!saveGuard.isCurrent(ticket)) return
      const fieldErrors = err instanceof ApiError ? draftErrorsFrom(err.fieldErrors) : {}
      const hasFieldErrors = Object.keys(fieldErrors).length > 0
      setEditor((open) =>
        open
          ? {
              ...open,
              saving: false,
              errors: fieldErrors,
              formError:
                err instanceof ApiError && err.status === 401
                  ? null
                  : hasFieldErrors
                    ? 'Hãy sửa các trường được đánh dấu.'
                    : requestErrorMessage(err, 'Không lưu được công việc'),
            }
          : open,
      )
    }
  }

  function cancelEditor() {
    saveGuard.cancel()
    setEditor(null)
  }

  const textHint = `${length}/${MAX_PARSE_CODE_POINTS} ký tự. Ví dụ: “${EXAMPLE}”.`

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-6xl">
      <PageHeader
        eyebrow={t('ai.eyebrow')}
        title={t('ai.title')}
        description={t('ai.description')}
      />

      {current.status === 'error' && (
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-destructive/40 bg-destructive/5 p-4"
        >
          <p className="text-sm text-destructive">
            Không tải được thông tin tài khoản (cần múi giờ để đọc hạn chót).
          </p>
          <Button variant="outline" className="h-11" onClick={reloadCurrentUser}>
            <RefreshCw aria-hidden="true" />
            Thử lại
          </Button>
        </div>
      )}

      <div role="status" aria-live="polite" className="mt-6 empty:hidden">
        {saved && (
          <p className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm text-foreground">
            <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-primary" />
            {saved}
          </p>
        )}
      </div>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <form
          noValidate
          onSubmit={analyze}
          aria-labelledby="ai-input-heading"
          className="space-y-4 rounded-2xl border border-border bg-card p-6 shadow-xs"
        >
          <h2
            id="ai-input-heading"
            className="flex items-center gap-2 text-lg font-semibold text-foreground"
          >
            <span className="inline-flex size-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Sparkles aria-hidden="true" className="size-4" />
            </span>
            {t('ai.inputHeading')}
          </h2>

          <div className="space-y-2">
            <Label htmlFor="ai-text">{t('ai.inputLabel')}</Label>
            <textarea
              id="ai-text"
              ref={textRef}
              className={`${CONTROL_CLASS} min-h-36`}
              value={text}
              placeholder={EXAMPLE}
              aria-invalid={textError ? true : undefined}
              aria-describedby={describedBy('ai-text', textHint, textError ?? undefined)}
              onChange={(event) => {
                setText(event.target.value)
                if (textError) setTextError(null)
              }}
            />
            {textError && (
              <p id="ai-text-error" className="text-sm text-destructive">
                {textError}
              </p>
            )}
            <p
              id="ai-text-hint"
              className={
                length > MAX_PARSE_CODE_POINTS
                  ? 'text-sm text-destructive'
                  : 'text-sm text-muted-foreground'
              }
            >
              {textHint}
            </p>
          </div>

          <div aria-live="polite" className="empty:hidden">
            {parse.status === 'error' && (
              <p
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              >
                {parse.message}
              </p>
            )}
            {parsing && (
              <div
                role="status"
                className="space-y-2 rounded-xl border border-border/70 bg-muted/40 p-3"
              >
                <p className="text-xs font-medium text-muted-foreground">{t('ai.analyzing')}</p>
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            <Button
              type="submit"
              className="h-11 rounded-full bg-gradient-to-r from-brand-blue via-brand-indigo to-brand-violet px-6 font-semibold text-white shadow-sm shadow-primary/20 hover:opacity-95"
              disabled={parsing || saving || !accountReady}
            >
              <WandSparkles aria-hidden="true" />
              {parsing ? t('ai.analyzing') : t('ai.analyze')}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11 rounded-full"
              disabled={saving || !accountReady}
              onClick={() => {
                // A parse still in flight must not replace the manual form when it resolves.
                if (parsing) {
                  parseGuard.cancel()
                  setParse({ status: 'idle' })
                }
                setSaved(null)
                openEditor('manual', EMPTY_FORM)
              }}
            >
              <PencilLine aria-hidden="true" />
              {t('ai.manualEntry')}
            </Button>
          </div>
          {current.status === 'loading' && (
            <p className="text-sm text-muted-foreground">Đang tải thông tin tài khoản…</p>
          )}
        </form>

        <div className="rounded-xl border border-border bg-card p-6">
          {editor ? (
            <TaskDraftForm
              key={editor.source}
              source={editor.source}
              form={editor.form}
              errors={editor.errors}
              formError={editor.formError}
              saving={editor.saving}
              timeZone={timeZone}
              onChange={(form) => setEditor((open) => (open ? { ...open, form } : open))}
              onSubmit={save}
              onCancel={cancelEditor}
            />
          ) : (
            <div className="py-10 text-center">
              <Sparkles aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
              <p className="mt-3 font-medium text-foreground">Chưa có bản nháp</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Nhập câu mô tả rồi bấm “Phân tích”, hoặc chọn “Nhập thủ công”.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
