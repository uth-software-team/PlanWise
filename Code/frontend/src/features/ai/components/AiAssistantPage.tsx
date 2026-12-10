import i18n from 'i18next'
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import {
  Bot,
  CheckCircle2,
  MessageSquarePlus,
  PencilLine,
  RefreshCw,
  SendHorizontal,
  Sparkles,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { reloadCurrentUser, useCurrentUser } from '@/features/auth/session'
import { ApiError } from '@/lib/apiClient'
import { getToken, subscribeToken } from '@/lib/auth-token'
import { cn } from '@/lib/utils'
import { isValidTimeZone } from '@/lib/zoned-time'

import { createTask, sendAssistantMessage } from '../api/aiApi'
import {
  buildRequest,
  entryFromResponse,
  isConversationRejected,
  questionError,
  USER_TEXT_MAX,
  type AssistantContext,
  type ChatEntry,
} from '../assistant'
import {
  codePointLength,
  createRequestGuard,
  DEFAULT_TIME_ZONE,
  draftErrorsFrom,
  EMPTY_FORM,
  formFromDraft,
  validateForm,
  type DraftErrors,
  type DraftForm,
} from '../draft'
import { fieldDescribedBy } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { TaskDraftForm } from './TaskDraftForm'

type SendState =
  | { status: 'idle' }
  | { status: 'sending' }
  /** `restart`: an earlier answer can no longer be sent back; only a new conversation helps. */
  | { status: 'error'; message: string; restart: boolean }

type Editor = {
  /** Changes with every new draft so the form is mounted fresh. */
  key: number
  source: 'ai' | 'manual'
  form: DraftForm
  errors: DraftErrors
  formError: string | null
  saving: boolean
}

function requestErrorMessage(error: unknown, action: string): string {
  if (error instanceof ApiError)
    return i18n.t('aiAssistantPage.actionErrorcodeHayThuLai', { action, errorCode: error.code })
  return i18n.t('aiAssistantPage.khongKetNoiDuocMay')
}

/**
 * "Trợ lý AI" (assistant phase 1): a read-only chat. POST /v1/ai/assistant/chat answers questions about the user's own
 * day, priorities and free time (DATA, written by the backend) and gives advice (ADVICE, from Gemini, signed). The
 * conversation lives only in this page's state. A task draft is saved only by "Lưu" (POST /v1/tasks); the assistant
 * itself never writes. On AI failure the history and the typed text are kept, and a task can be entered by hand.
 */
export function AiAssistantPage() {
  const { t } = useTranslation()
  const suggestions = [
    t('aiAssistantPage.suggestionToday'),
    t('aiAssistantPage.suggestionFirst'),
    t('aiAssistantPage.suggestionFree'),
  ]
  const token = useSyncExternalStore(subscribeToken, getToken)
  const current = useCurrentUser()
  const [chatGuard] = useState(createRequestGuard)
  const [saveGuard] = useState(createRequestGuard)

  const [history, setHistory] = useState<ChatEntry[]>([])
  const [context, setContext] = useState<AssistantContext | null>(null)
  const [text, setText] = useState('')
  const [textError, setTextError] = useState<string | null>(null)
  const [send, setSend] = useState<SendState>({ status: 'idle' })
  const [editor, setEditor] = useState<Editor | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const nextId = useRef(1)

  // Another account (or sign-out) never sees this conversation, draft or late results.
  const [shownToken, setShownToken] = useState(token)
  if (shownToken !== token) {
    setShownToken(token)
    setHistory([])
    setContext(null)
    setText('')
    setTextError(null)
    setSend({ status: 'idle' })
    setEditor(null)
    setSaved(null)
  }

  useEffect(
    () => () => {
      chatGuard.cancel()
      saveGuard.cancel()
    },
    [chatGuard, saveGuard],
  )

  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [history, send.status])

  const accountZone = current.status === 'ready' ? current.user.timezone : undefined
  const timeZone = accountZone && isValidTimeZone(accountZone) ? accountZone : DEFAULT_TIME_ZONE
  const accountReady = current.status === 'ready'
  const sending = send.status === 'sending'
  // While a save is in flight, no new draft may replace the form: its result would be dropped though the task exists.
  const saving = editor?.saving === true
  const length = codePointLength(text)

  function openEditor(source: Editor['source'], form: DraftForm) {
    setEditor({ key: nextId.current++, source, form, errors: {}, formError: null, saving: false })
  }

  async function ask(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (sending || saving || !accountReady) return
    const error = questionError(text)
    if (error) {
      setTextError(error)
      textRef.current?.focus()
      return
    }
    const question = text
    const sentHistory = history
    setTextError(null)
    setSaved(null)
    const ticket = chatGuard.begin()
    setSend({ status: 'sending' })
    try {
      const response = await sendAssistantMessage(buildRequest(sentHistory, question, context))
      if (!chatGuard.isCurrent(ticket)) return
      const userEntry: ChatEntry = { id: nextId.current++, role: 'user', text: question }
      const answer = entryFromResponse(response, nextId.current++)
      if (!answer) {
        setSend({
          status: 'error',
          restart: false,
          message: t('aiAssistantPage.troLyTraLoiKhong'),
        })
        return
      }
      // The history grows only on success, so a failed turn is never sent back.
      setHistory([...sentHistory, userEntry, answer])
      setContext(response.context ?? null)
      setText('')
      setSend({ status: 'idle' })
      if (response.taskDraft) openEditor('ai', formFromDraft(response.taskDraft, timeZone))
    } catch (err) {
      if (!chatGuard.isCurrent(ticket)) return
      if (err instanceof ApiError && err.status === 400) {
        if (isConversationRejected(err.fieldErrors)) {
          setSend({
            status: 'error',
            restart: true,
            message: t('aiAssistantPage.khongTheTiepTucCuoc'),
          })
        } else {
          setSend({ status: 'idle' })
          setTextError(err.message)
          textRef.current?.focus()
        }
      } else if (err instanceof ApiError && err.status === 503) {
        setSend({
          status: 'error',
          restart: false,
          message: t('aiAssistantPage.aiTamThoiKhongDung'),
        })
      } else if (err instanceof ApiError && err.status === 429) {
        setSend({
          status: 'error',
          restart: false,
          message: t('aiAssistantPage.banDaDungAiQua'),
        })
      } else if (err instanceof ApiError && err.status === 401) {
        // The API client ended the session; the route guard goes to /login.
        setSend({ status: 'idle' })
      } else {
        setSend({
          status: 'error',
          restart: false,
          message: requestErrorMessage(err, t('aiAssistantPage.khongGuiDuocCauHoi')),
        })
      }
    }
  }

  function newConversation() {
    chatGuard.cancel()
    setHistory([])
    setContext(null)
    setSend({ status: 'idle' })
    setTextError(null)
    textRef.current?.focus()
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter adds a line; never while an IME (Vietnamese Telex/VNI) is composing.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void ask()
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
      setSaved(
        t('aiAssistantPage.daLuuCongViecRequesttitle', {
          requestTitle: task.title ?? result.request.title,
        }),
      )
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
                    ? t('aiAssistantPage.haySuaCacTruongDuoc')
                    : requestErrorMessage(err, t('aiAssistantPage.khongLuuDuocCongViec')),
            }
          : open,
      )
    }
  }

  function cancelEditor() {
    saveGuard.cancel()
    setEditor(null)
  }

  const textHint = t('aiAssistantPage.lengthUserTextMaxKy', {
    length,
    USER_TEXT_MAX,
    PRIVACY_HINT: i18n.t('aiAssistantPage.privacyHint'),
  })

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-6xl">
      <PageHeader
        eyebrow={t('ai.eyebrow')}
        title={t('ai.title')}
        description={t('ai.description')}
        actions={
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={history.length === 0 && send.status !== 'error'}
            onClick={newConversation}
          >
            <MessageSquarePlus aria-hidden="true" />
            {t('aiAssistantPage.cuocTroChuyenMoi')}
          </Button>
        }
      />

      {current.status === 'error' && (
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-destructive/40 bg-destructive/5 p-4"
        >
          <p className="text-sm text-destructive">{t('aiAssistantPage.khongTaiDuocThongTin')}</p>
          <Button variant="outline" className="h-11" onClick={reloadCurrentUser}>
            <RefreshCw aria-hidden="true" />
            {t('aiAssistantPage.thuLai')}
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

      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <form
          noValidate
          onSubmit={ask}
          aria-labelledby="ai-chat-heading"
          className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6"
        >
          <h2
            id="ai-chat-heading"
            className="flex items-center gap-2 text-lg font-semibold text-foreground"
          >
            <Sparkles aria-hidden="true" className="size-5 text-primary" />
            {t('aiAssistantPage.troChuyen')}
          </h2>

          <div
            ref={logRef}
            role="log"
            aria-live="polite"
            aria-label={t('aiAssistantPage.cuocTroChuyenVoiTro')}
            tabIndex={0}
            className="max-h-112 min-h-48 space-y-3 overflow-y-auto rounded-md border border-border bg-background p-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {history.length === 0 ? (
              <div className="py-6 text-center">
                <Bot aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
                <p className="mt-3 font-medium text-foreground">
                  {t('aiAssistantPage.banCanGiupGiHom')}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t('aiAssistantPage.thuMotCauHoi')}
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {suggestions.map((suggestion) => (
                    <Button
                      key={suggestion}
                      type="button"
                      variant="outline"
                      className="h-11"
                      disabled={sending || !accountReady}
                      onClick={() => {
                        setText(suggestion)
                        setTextError(null)
                        textRef.current?.focus()
                      }}
                    >
                      {suggestion}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              history.map((entry) => (
                <div
                  key={entry.id}
                  className={cn('flex', entry.role === 'user' ? 'justify-end' : 'justify-start')}
                >
                  <div
                    className={cn(
                      'max-w-[85%] rounded-xl px-4 py-2 text-sm whitespace-pre-wrap',
                      entry.role === 'user'
                        ? 'bg-primary text-primary-foreground'
                        : 'border border-border bg-card text-foreground',
                    )}
                  >
                    <span className="sr-only">
                      {entry.role === 'user'
                        ? t('aiAssistantPage.ban')
                        : t('aiAssistantPage.troLy')}
                    </span>
                    {entry.text}
                  </div>
                </div>
              ))
            )}
            {sending && (
              <p className="text-sm text-muted-foreground">{t('aiAssistantPage.thinking')}</p>
            )}
          </div>

          <div aria-live="polite" className="empty:hidden">
            {send.status === 'error' && (
              <div
                role="alert"
                className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              >
                <p>{send.message}</p>
                {send.restart && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11"
                    onClick={newConversation}
                  >
                    <MessageSquarePlus aria-hidden="true" />
                    {t('aiAssistantPage.batDauCuocTroChuyen')}
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="ai-text">{t('aiAssistantPage.cauHoi')}</Label>
            <Textarea
              className="min-h-24"
              id="ai-text"
              ref={textRef}
              value={text}
              placeholder={t('aiAssistantPage.viDuThuSauMinh')}
              aria-invalid={textError ? true : undefined}
              aria-describedby={fieldDescribedBy('ai-text', textHint, textError ?? undefined)}
              onKeyDown={onKeyDown}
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
                length > USER_TEXT_MAX
                  ? 'text-sm text-destructive'
                  : 'text-sm text-muted-foreground'
              }
            >
              {textHint}
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <Button
              type="submit"
              className="h-11"
              disabled={
                sending || saving || !accountReady || (send.status === 'error' && send.restart)
              }
            >
              <SendHorizontal aria-hidden="true" />
              {sending ? t('aiAssistantPage.dangGui') : t('aiAssistantPage.gui')}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={saving || !accountReady}
              onClick={() => {
                setSaved(null)
                openEditor('manual', EMPTY_FORM)
              }}
            >
              <PencilLine aria-hidden="true" />
              {t('aiAssistantPage.nhapThuCong')}
            </Button>
          </div>
          {current.status === 'loading' && (
            <p className="text-sm text-muted-foreground">
              {t('aiAssistantPage.dangTaiThongTinTai')}
            </p>
          )}
        </form>

        <div className="rounded-xl border border-border bg-card p-6">
          {editor ? (
            <TaskDraftForm
              key={editor.key}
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
              <p className="mt-3 font-medium text-foreground">
                {t('aiAssistantPage.chuaCoBanNhap')}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t('aiAssistantPage.nhoTroLyTaoViec')}
                {t('aiAssistantPage.chiDuocLuuKhiBan')}
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
