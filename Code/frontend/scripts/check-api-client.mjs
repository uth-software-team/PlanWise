// FE-02 behaviour checks for src/lib/apiClient.ts + src/lib/auth-token.ts, without a test framework.
// The real modules are loaded through Vite SSR (so `@/` and import.meta.env work); storage is faked.
//
//   npm run check:api-client
//     T1–T13 with a fake fetch and fake tokens. No backend or network needed.
//     T10 field errors (ApiError.fieldErrors), T11 safe ?redirect= (SA-13), T12 shared logout,
//     T13 current-user store bound to the token (FE-AU).
//     T14 group detail store: stale responses after a write, a token change or leaving the page (FE-GR-01a, B2).
//     T15 transfer / leave / remove with the same rules, plus the successor name shown in the leave dialog (FE-GR-01b).
//     T16 AI parse page (FE-AI): account-zone deadline conversion, draft → form → TaskCreateRequest, text limit,
//         parse/create requests, newest-request guard bound to the token.
//     T17 LEADER assignment list / create / revoke: exact requests, stale results, 403 / 404 / 409, and an
//         unconfirmed create (network failure, 5xx, unreadable or invalid 2xx) never resent by a refresh (FE-AS-01).
//     T18 forgot / reset password (FE-AU-04): exact requests without a token, invalid-link detection, field errors.
//     T19 pending assignment inbox (FE-AS-02): GET ?status=PENDING, accept/decline by assignment id, blank reason,
//         409 recovery by GET only (never a second POST), account switch / route exit with GET or POST in flight,
//         an older GET never brings back a removed item,
//         decline 409 / 404 / 5xx / network / unreadable 2xx lock the item (no second POST). Store assertions only; UI behaviour is a manual check.
//     T20 email verification (AU-05): register 202 → void, verify / resend requests, 403 EMAIL_NOT_VERIFIED and 429
//         messages, token read from the URL fragment, new public-only pages refused as redirect targets.
//     T21 accepted assignments (FE-3, AS-03): GET ?status=ACCEPTED, PATCH task-status by assignment id with
//         taskVersion, busy item never sent twice, new version after success, 409/403/404/5xx reload by GET only,
//         400 keeps the item, only TODO/IN_PROGRESS/COMPLETED, account switch / section exit drop late results.
//     T22 group BUSY/FREE grid (flow 6): weeks/days in the account zone (browser in UTC, DST), exact GET window,
//         stale weeks/tokens, 403/400.
//     T23 tasks page fixes (review #87): deadlines read/shown in the account zone whatever the browser zone (DST gap
//         rejected), and the token subscription ignores other storage keys (e.g. a theme change in another tab).
//     T24 password rules (8–72 bytes, uppercase, digit, special character) and email shape, same as CredentialRules.java;
//     T24c register password confirmation (FE only).
//     T25 personal schedule (FIX-04): fixed events (ONCE/WEEKLY) in the account zone whatever the browser zone, half-open day
//         slices, chips outside 06:00–24:00, agenda rows, DST inside and outside the grid (Santiago, New York), repeated /
//         missing local times and unchanged instants in Generate/Edit, zone guard, Retry, Refresh / account sync without a
//         range, late responses. Pure functions and the controller only; page effects and rendering are manual checks.
//     T27 in-app notifications (WP-1): exact GETs, mark one / mark all (one PATCH, badge and list re-read from the server),
//         busy rows, 404 reload, account switch / sign-out dropping the old account and its late responses, newest GET wins.
//     T28 read-only group tasks (WP-2b): exact list/detail requests, assignee null ("Chưa phân công"), paging without
//         mixed rows, late list/detail responses dropped after a group switch, an account switch or close, 403/404
//         clear everything, other errors keep the page and retry, deadline text in the account zone. Store and labels
//         only; page effects and rendering are manual checks.
//     T29 group invitations (WP-2a): notification links for the four invitation types, the LEADER list (invite / revoke
//         sent once, busy, reload by GET after 4xx), the recipient inbox, and the shared detail (accept / decline /
//         revoke sent once, a conflict reloads by GET only, 404 = unavailable, account switch drops late results).
//         Stores and links only; page effects and rendering are manual checks.
//     T33 QA v1.0.0 BUG-02/03/08 (schedule): Edit/Delete/Discard refused with 404 or 409 STALE_VERSION/DATA_CONFLICT
//         re-read the proposal by its ID only (write never resent; gone → dropped + Calendar reload), edit reasons of a
//         409 CONSTRAINT_VIOLATION kept for the form, rejected-Confirm conflicts cleared by a successful Calendar load,
//         and a failed refresh keeps the last active conflicts of the same range marked outdated.
//     T41 subtask progress (T07c): text over children not cancelled, every child cancelled (percent null) shown as "—"
//         with an empty bar, group progress kept with a null percent only when all children are cancelled.
//     T40 group task hierarchy (T07b): parentTaskId/progress read from the group list (unreadable values dropped), the
//         parent line, parent candidates, newTask.parentTaskId, hierarchy 409 texts, TASK_BECAME_PARENT history label.
//     T35 AI assistant chat (phase 1): USER/ADVICE/DATA wire messages (DATA text never sent), history trimming
//         (newest question kept, oldest whole pairs dropped at 20 messages / 12000 code points), the longest ADVICE answer
//         sent back verbatim, 400 on the conversation → new conversation, 429/503 keep the session, complete answers only.
//         Pure logic and requests; page rendering is a manual check.
//     T42 scheduling setup card (UI/UX Phase 3, 3.1): rule/event counts, NO_AVAILABILITY_RULE link flag.
//     T43 pending counts (UI/UX Phase 3, 3.2): exact GETs, counts read, failures hidden, account switch, newest wins.
//     T44 group sections + breadcrumb (UI/UX Phase 3, 3.3–3.4): ?section= parsing, nav labels, collaboration root.
//     T45 planning window on the setup card (SCH-PW-UI): rules partly / fully outside, switched-off ignored, bad window hidden.
//     T39 task hierarchy (T07a): root/children list filters (never both), subtask create with parentTaskId, move to
//         root sends parentTaskId null, the six hierarchy 409 texts (not stale copies), drill-down/ancestor/candidate
//         helpers. Requests and pure logic only; the page is a manual check.
//   npm run check:api-client -- --base http://localhost:5173/api/v1
//     I2–I3 against a running backend through that base URL. Reads PLANWISE_CHECK_TOKEN (a valid
//     token) and PLANWISE_CHECK_EMAIL from the environment; the token is never printed.
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const KEY = 'planwise.accessToken'
const LEGACY_KEY = 'planwise_token'

// ---------- fake browser storage ----------

const store = new Map()
const fakeStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
}
Object.defineProperty(globalThis, 'localStorage', {
  value: fakeStorage,
  configurable: true,
  writable: true,
})
Object.defineProperty(globalThis, 'window', {
  value: globalThis,
  configurable: true,
  writable: true,
})
globalThis.addEventListener ??= () => {}
globalThis.removeEventListener ??= () => {}

// ---------- module loading ----------

async function startVite(baseUrl) {
  if (baseUrl === undefined) delete process.env.VITE_API_BASE_URL
  else process.env.VITE_API_BASE_URL = baseUrl
  return createServer({
    root: ROOT,
    configFile: `${ROOT}/vite.config.ts`,
    // Never read .env* files: the base URL is the default or the one passed in explicitly.
    envDir: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
    logLevel: 'error',
  })
}

/** Re-evaluates both modules, so module-load behaviour (legacy key cleanup) runs against `store`. */
async function load(server) {
  server.moduleGraph.invalidateAll()
  const api = await server.ssrLoadModule('/src/lib/apiClient.ts')
  const auth = await server.ssrLoadModule('/src/lib/auth-token.ts')
  const session = await server.ssrLoadModule('/src/features/auth/session.ts')
  const redirect = await server.ssrLoadModule('/src/lib/safe-redirect.ts')
  const groups = await server.ssrLoadModule('/src/features/groups/groupDetailStore.ts')
  const groupsApi = await server.ssrLoadModule('/src/features/groups/api/groupsApi.ts')
  const groupLabels = await server.ssrLoadModule('/src/features/groups/labels.ts')
  const zoned = await server.ssrLoadModule('/src/lib/zoned-time.ts')
  const aiDraft = await server.ssrLoadModule('/src/features/ai/draft.ts')
  const aiApi = await server.ssrLoadModule('/src/features/ai/api/aiApi.ts')
  const assistant = await server.ssrLoadModule('/src/features/ai/assistant.ts')
  const assignments = await server.ssrLoadModule(
    '/src/features/assignments/groupAssignmentsStore.ts',
  )
  const assignmentsApi = await server.ssrLoadModule(
    '/src/features/assignments/api/assignmentsApi.ts',
  )
  const inbox = await server.ssrLoadModule('/src/features/assignments/pendingInboxStore.ts')
  const accepted = await server.ssrLoadModule('/src/features/assignments/acceptedTasksStore.ts')
  const inboxDeepLink = await server.ssrLoadModule('/src/features/assignments/inboxDeepLink.ts')
  const taskTime = await server.ssrLoadModule('/src/features/tasks/taskTime.ts')
  const availability = await server.ssrLoadModule('/src/features/groups/availability.ts')
  const availabilityStore = await server.ssrLoadModule(
    '/src/features/groups/groupAvailabilityStore.ts',
  )
  const authApi = await server.ssrLoadModule('/src/features/auth/api/authApi.ts')
  const authErrors = await server.ssrLoadModule('/src/features/auth/errors.ts')
  const verifyLink = await server.ssrLoadModule('/src/features/auth/verify-link.ts')
  // UI text comes from the i18next singleton: initialise it once, in Vietnamese (the app default), before any module that translates.
  if (!globalThis.__planwiseI18nReady) {
    const i18nModule = await server.ssrLoadModule('/src/i18n/index.ts')
    await i18nModule.default.changeLanguage('vi')
    globalThis.__planwiseI18nReady = true
  }
  const calendarTime = await server.ssrLoadModule('/src/features/schedule/calendarTime.ts')
  const scheduleApi = await server.ssrLoadModule('/src/features/schedule/api/scheduleApi.ts')
  const notifications = await server.ssrLoadModule(
    '/src/features/notifications/notificationStore.ts',
  )
  const notificationsApi = await server.ssrLoadModule(
    '/src/features/notifications/api/notificationsApi.ts',
  )
  const groupTasksStore = await server.ssrLoadModule('/src/features/groups/groupTasksStore.ts')
  const groupTasksApi = await server.ssrLoadModule('/src/features/groups/api/groupTasksApi.ts')
  const groupTaskContent = await server.ssrLoadModule('/src/features/groups/groupTaskContent.ts')
  const groupTaskLabels = await server.ssrLoadModule('/src/features/groups/groupTaskLabels.ts')
  const invitationsApi = await server.ssrLoadModule('/src/features/groups/api/invitationsApi.ts')
  const leaderInvitations = await server.ssrLoadModule(
    '/src/features/groups/groupInvitationsStore.ts',
  )
  const invitationInbox = await server.ssrLoadModule('/src/features/groups/invitationInboxStore.ts')
  const invitationDetail = await server.ssrLoadModule(
    '/src/features/groups/invitationDetailStore.ts',
  )
  const nav = await server.ssrLoadModule('/src/app/nav.ts')
  const dashboardApi = await server.ssrLoadModule('/src/features/dashboard/api/dashboardApi.ts')
  const dashboardTasksStore = await server.ssrLoadModule(
    '/src/features/dashboard/dashboardTasksStore.ts',
  )
  const groupDashboardStore = await server.ssrLoadModule(
    '/src/features/groups/groupDashboardStore.ts',
  )
  const groupDashboardTasksStore = await server.ssrLoadModule(
    '/src/features/groups/groupDashboardTasksStore.ts',
  )
  const assignmentHistoryStore = await server.ssrLoadModule(
    '/src/features/assignments/assignmentHistoryStore.ts',
  )
  const commonTimesStore = await server.ssrLoadModule('/src/features/groups/commonTimesStore.ts')
  const groupEventsApi = await server.ssrLoadModule('/src/features/groups/api/groupEventsApi.ts')
  const groupEventsStore = await server.ssrLoadModule('/src/features/groups/groupEventsStore.ts')
  return {
    nav,
    dashboardApi,
    dashboardTasksStore,
    groupDashboardStore,
    groupDashboardTasksStore,
    assignmentHistoryStore,
    commonTimesStore,
    groupEventsApi,
    groupEventsStore,
    api,
    auth,
    session,
    redirect,
    groups,
    groupsApi,
    groupLabels,
    zoned,
    aiDraft,
    aiApi,
    assistant,
    assignments,
    assignmentsApi,
    inbox,
    accepted,
    inboxDeepLink,
    taskTime,
    availability,
    availabilityStore,
    authApi,
    authErrors,
    verifyLink,
    calendarTime,
    scheduleApi,
    notifications,
    notificationsApi,
    groupTasksStore,
    groupTasksApi,
    groupTaskContent,
    groupTaskLabels,
    invitationsApi,
    leaderInvitations,
    invitationInbox,
    invitationDetail,
  }
}

// ---------- fake fetch ----------

let calls = []
let respond = () => new Response(null, { status: 500 })
const realFetch = globalThis.fetch

function useFakeFetch(handler) {
  calls = []
  respond = handler
  globalThis.fetch = async (url, init = {}) => {
    const auth = new Headers(init.headers).get('Authorization')
    const method = init.method ?? 'GET'
    const request = { url: String(url), auth, method, body: init.body }
    calls.push(request)
    return respond(request)
  }
}

/** A response the test releases later: `gate.release(response)`. */
function deferred() {
  let release
  const promise = new Promise((resolve) => (release = resolve))
  return { promise, release }
}

const groupBody = (name, memberEmails) =>
  json(200, {
    success: true,
    data: {
      id: 7,
      groupName: name,
      members: memberEmails.map((email, index) => ({
        userId: index + 1,
        email,
        role: index === 0 ? 'LEADER' : 'MEMBER',
        status: 'ACTIVE',
      })),
    },
  })
/** Group 7 with explicit roles and successor: members = [[userId, role], ...]. */
const groupWith = (name, members, successorUserId) =>
  json(200, {
    success: true,
    data: {
      id: 7,
      groupName: name,
      successorUserId,
      members: members.map(([userId, role]) => ({
        userId,
        email: `u${userId}@x`,
        role,
        status: 'ACTIVE',
      })),
    },
  })
const noContent = () => new Response(null, { status: 204 })
const stale = () =>
  json(409, { success: false, code: 'STALE_VERSION', message: 'Data was changed' })
const forbidden = () => json(403, { success: false, code: 'FORBIDDEN', message: 'Forbidden' })

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// ---------- assertions ----------

const results = []

async function check(id, description, fn) {
  try {
    await fn()
    results.push({ id, ok: true })
    console.log(`PASS ${id} ${description}`)
  } catch (err) {
    results.push({ id, ok: false })
    console.log(`FAIL ${id} ${description}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

function expectEqual(actual, expected, what) {
  if (actual !== expected) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

async function expectApiError(promise, status, code) {
  try {
    await promise
  } catch (err) {
    expectEqual(err?.name, 'ApiError', 'error type')
    expectEqual(err.status, status, 'error status')
    expectEqual(err.code, code, 'error code')
    return
  }
  throw new Error(`expected ApiError ${status} ${code}, but the request succeeded`)
}

/** Awaits a rejected request and returns the error (fails if it resolved). */
async function caught(promise) {
  try {
    await promise
  } catch (err) {
    return err
  }
  throw new Error('expected the request to fail, but it succeeded')
}

/** Lets pending promise callbacks (fetch handlers, .then) run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function reset(entries = {}) {
  store.clear()
  for (const [k, v] of Object.entries(entries)) store.set(k, v)
}

// ---------- T1–T9: fake fetch, fake tokens ----------

async function unitChecks() {
  const server = await startVite(undefined)
  try {
    await check('T1', 'sends the stored token as a Bearer header', async () => {
      reset({ [KEY]: 'fake-a' })
      const { api } = await load(server)
      useFakeFetch(() => json(200, { success: true, data: { id: 1 } }))
      const data = await api.apiRequest('/users/me')
      expectEqual(calls[0].auth, 'Bearer fake-a', 'Authorization')
      expectEqual(data.id, 1, 'data.id')
    })

    await check('T2', 'legacy key alone is never used and is removed', async () => {
      reset({ [LEGACY_KEY]: 'fake-legacy' })
      const { api } = await load(server)
      expectEqual(store.has(LEGACY_KEY), false, 'legacy key present')
      useFakeFetch(() => json(200, { success: true, data: null }))
      await api.apiRequest('/users/me')
      expectEqual(calls[0].auth, null, 'Authorization')
    })

    await check('T3', 'two keys with different accounts: the current session wins', async () => {
      reset({ [KEY]: 'fake-a', [LEGACY_KEY]: 'fake-b' })
      const { api } = await load(server)
      useFakeFetch(() => json(200, { success: true, data: null }))
      await api.apiRequest('/users/me')
      expectEqual(calls[0].auth, 'Bearer fake-a', 'Authorization')
      expectEqual(store.has(LEGACY_KEY), false, 'legacy key present')
      expectEqual(store.get(KEY), 'fake-a', 'current token')
    })

    await check('T4', 'logout clears both keys; the legacy token does not come back', async () => {
      reset({ [KEY]: 'fake-a' })
      const { api, auth } = await load(server)
      store.set(LEGACY_KEY, 'fake-old') // e.g. written again by an old tab
      auth.clearToken()
      expectEqual(store.has(KEY), false, 'current key present')
      expectEqual(store.has(LEGACY_KEY), false, 'legacy key present')
      expectEqual(api.getAuthToken(), '', 'getAuthToken()')
      useFakeFetch(() => json(200, { success: true, data: null }))
      await api.apiRequest('/users/me')
      expectEqual(calls[0].auth, null, 'Authorization')
    })

    await check('T5', '401 (JSON body) for the current token ends the session', async () => {
      reset({ [KEY]: 'fake-a' })
      const { api, auth } = await load(server)
      let notified = 0
      const unsubscribe = auth.subscribeToken(() => notified++)
      useFakeFetch(() =>
        json(401, { success: false, code: 'UNAUTHENTICATED', message: 'Authentication required' }),
      )
      await expectApiError(api.apiRequest('/users/me'), 401, 'UNAUTHENTICATED')
      unsubscribe()
      expectEqual(store.has(KEY), false, 'token present')
      expectEqual(notified > 0, true, 'listener notified')
    })

    await check('T6', '401 with an empty body also ends the session', async () => {
      reset({ [KEY]: 'fake-a' })
      const { api } = await load(server)
      useFakeFetch(() => new Response(null, { status: 401 }))
      await expectApiError(api.apiRequest('/users/me'), 401, 'HTTP_ERROR')
      expectEqual(store.has(KEY), false, 'token present')
    })

    await check('T7', 'late 401 for token A after switching to B keeps B', async () => {
      reset({ [KEY]: 'fake-a' })
      const { api, auth } = await load(server)
      let release
      const gate = new Promise((resolve) => (release = resolve))
      useFakeFetch(() =>
        gate.then(() => json(401, { success: false, code: 'UNAUTHENTICATED', message: 'expired' })),
      )
      const pending = api.apiRequest('/users/me')
      await Promise.resolve()
      expectEqual(calls[0]?.auth, 'Bearer fake-a', 'Authorization of the pending request')
      auth.setToken('fake-b')
      release()
      await expectApiError(pending, 401, 'UNAUTHENTICATED')
      expectEqual(store.get(KEY), 'fake-b', 'current token')
    })

    await check('T8', '403 keeps the session', async () => {
      reset({ [KEY]: 'fake-a' })
      const { api } = await load(server)
      useFakeFetch(() => json(403, { success: false, code: 'FORBIDDEN', message: 'Access denied' }))
      await expectApiError(api.apiRequest('/groups/1'), 403, 'FORBIDDEN')
      expectEqual(store.get(KEY), 'fake-a', 'current token')
    })

    await check('T9a', 'default base URL is /api/v1', async () => {
      reset()
      const { api } = await load(server)
      useFakeFetch(() => json(200, { success: true, data: null }))
      await api.apiRequest('/users/me')
      expectEqual(calls[0].url, '/api/v1/users/me', 'URL')
    })

    await check(
      'T10a',
      '400 INVALID_INPUT (one planning bound missing) gives fieldErrors',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { api } = await load(server)
        useFakeFetch(() =>
          json(400, {
            success: false,
            code: 'INVALID_INPUT',
            message: 'Invalid input',
            data: { planningEnd: 'planningStart and planningEnd must be sent together' },
          }),
        )
        const err = await caught(api.apiRequest('/users/me', { method: 'PUT', body: '{}' }))
        expectEqual(err.code, 'INVALID_INPUT', 'code')
        expectEqual(
          err.fieldErrors.planningEnd,
          'planningStart and planningEnd must be sent together',
          'fieldErrors.planningEnd',
        )
        expectEqual(err.conflicts.length, 0, 'conflicts')
      },
    )

    await check(
      'T10b',
      '400 INVALID_TIME_RANGE (start >= end) gives fieldErrors.planningEnd',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { api } = await load(server)
        useFakeFetch(() =>
          json(400, {
            success: false,
            code: 'INVALID_TIME_RANGE',
            message: 'planningStart must be before planningEnd',
            data: { planningEnd: 'must be after planningStart' },
          }),
        )
        const err = await caught(api.apiRequest('/users/me', { method: 'PUT', body: '{}' }))
        expectEqual(err.code, 'INVALID_TIME_RANGE', 'code')
        expectEqual(
          err.fieldErrors.planningEnd,
          'must be after planningStart',
          'fieldErrors.planningEnd',
        )
        expectEqual(err.message, 'planningStart must be before planningEnd', 'message')
      },
    )

    await check(
      'T10c',
      '400 with null or empty data: no field errors, general message kept',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { api } = await load(server)
        for (const data of [null, {}, ['x'], { nested: { a: 'b' } }]) {
          useFakeFetch(() =>
            json(400, { success: false, code: 'INVALID_INPUT', message: 'Invalid input', data }),
          )
          const err = await caught(api.apiRequest('/users/me', { method: 'PUT', body: '{}' }))
          expectEqual(
            Object.keys(err.fieldErrors).length,
            0,
            `fieldErrors for ${JSON.stringify(data)}`,
          )
          expectEqual(err.message, 'Invalid input', 'message')
        }
      },
    )

    await check('T10d', '409 conflicts are still read; fieldErrors stays empty', async () => {
      reset({ [KEY]: 'fake-a' })
      const { api } = await load(server)
      const conflict = { sessionId: 7, code: 'SESSION_OVERLAP', message: 'overlap' }
      useFakeFetch(() =>
        json(409, {
          success: false,
          code: 'CONSTRAINT_VIOLATION',
          message: 'Conflicts',
          data: { conflicts: [conflict] },
        }),
      )
      const err = await caught(api.apiRequest('/schedules/confirm', { method: 'POST', body: '{}' }))
      expectEqual(err.conflicts.length, 1, 'conflicts')
      expectEqual(err.conflicts[0].code, 'SESSION_OVERLAP', 'conflicts[0].code')
      expectEqual(Object.keys(err.fieldErrors).length, 0, 'fieldErrors')
    })

    await check(
      'T11',
      'resolveRedirect keeps safe in-app paths, everything else goes to /tasks',
      async () => {
        reset()
        const { redirect } = await load(server)
        const origin = 'http://localhost:5173'
        const cases = [
          ['/settings', '/settings'],
          ['/settings?tab=profile#top', '/settings?tab=profile#top'],
          ['/schedule?from=2026-12-01', '/schedule?from=2026-12-01'],
          [null, '/tasks'],
          [undefined, '/tasks'],
          ['', '/tasks'],
          ['tasks', '/tasks'],
          ['//evil.com', '/tasks'],
          ['//evil.com/path', '/tasks'],
          ['/\\evil.com', '/tasks'],
          ['/\t/evil.com', '/tasks'],
          ['/\n/evil.com', '/tasks'],
          ['https://evil.com', '/tasks'],
          ['javascript:alert(1)', '/tasks'],
          ['/login', '/tasks'],
          ['/register?redirect=/x', '/tasks'],
          ['/forgot-password', '/tasks'],
          ['/reset-password?token=abc', '/tasks'],
          ['/register/check-email', '/tasks'],
          ['/verify-email#token=abc', '/tasks'],
        ]
        for (const [input, expected] of cases) {
          expectEqual(
            redirect.resolveRedirect(input, origin),
            expected,
            `resolveRedirect(${JSON.stringify(input)})`,
          )
        }
      },
    )

    await check('T12a', 'signOut ends the local session even when the network fails', async () => {
      reset({ [KEY]: 'fake-a' })
      const { session } = await load(server)
      useFakeFetch(() => Promise.reject(new TypeError('Failed to fetch')))
      session.signOut()
      expectEqual(store.has(KEY), false, 'token present right after signOut')
      await settle()
      expectEqual(calls[0]?.url, '/api/v1/auth/logout', 'logout URL')
      expectEqual(calls[0]?.auth, 'Bearer fake-a', 'logout sends the old token')
      expectEqual(store.has(KEY), false, 'token present after the failed call')
    })

    await check('T12b', 'a late 401 for the logout request keeps a newer session', async () => {
      reset({ [KEY]: 'fake-a' })
      const { session, auth } = await load(server)
      let release
      const gate = new Promise((resolve) => (release = resolve))
      useFakeFetch(() =>
        gate.then(() => json(401, { success: false, code: 'UNAUTHENTICATED', message: 'expired' })),
      )
      session.signOut()
      auth.setToken('fake-b')
      release()
      await settle()
      expectEqual(store.get(KEY), 'fake-b', 'current token')
    })

    await check(
      'T13a',
      'current user: a late GET for token A is dropped after switching to B',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { session, auth } = await load(server)
        let release
        const gate = new Promise((resolve) => (release = resolve))
        useFakeFetch(({ auth: header }) =>
          header === 'Bearer fake-a'
            ? gate.then(() =>
                json(200, { success: true, data: { id: 1, email: 'a@example.test' } }),
              )
            : json(200, { success: true, data: { id: 2, email: 'b@example.test' } }),
        )
        const unsubscribe = session.subscribeCurrentUser(() => {})
        try {
          expectEqual(session.getCurrentUserSnapshot().status, 'loading', 'status while A loads')
          auth.setToken('fake-b') // e.g. a login in another tab
          await settle()
          release()
          await settle()
          const state = session.getCurrentUserSnapshot()
          expectEqual(state.status, 'ready', 'status')
          expectEqual(state.user?.email, 'b@example.test', 'user after the late A response')
        } finally {
          unsubscribe()
        }
      },
    )

    await check(
      'T13b',
      'current user: a saved profile updates the store only for its own token',
      async () => {
        reset({ [KEY]: 'fake-b' })
        const { session } = await load(server)
        useFakeFetch(() =>
          json(200, { success: true, data: { id: 2, email: 'b@example.test', fullName: 'Old' } }),
        )
        const unsubscribe = session.subscribeCurrentUser(() => {})
        try {
          await settle()
          expectEqual(session.getCurrentUserSnapshot().user?.fullName, 'Old', 'loaded name')
          const late = session.setCurrentUser(
            { id: 1, email: 'a@example.test', fullName: 'A' },
            'fake-a',
          )
          expectEqual(late, false, 'PUT result for an ended session accepted')
          expectEqual(
            session.getCurrentUserSnapshot().user?.fullName,
            'Old',
            'name after the late PUT',
          )
          const saved = session.setCurrentUser(
            { id: 2, email: 'b@example.test', fullName: 'New' },
            'fake-b',
          )
          expectEqual(saved, true, 'PUT result for the current session accepted')
          expectEqual(session.getCurrentUserSnapshot().user?.fullName, 'New', 'name after the PUT')
        } finally {
          unsubscribe()
        }
      },
    )

    // ---------- T14: group detail store (FE-GR-01a, rules B2) ----------

    const isGet = (req) => req.method === 'GET' && req.url.endsWith('/groups/7')
    // WP-2a: the direct add is gone, so these B2 write rules are exercised with the LEADER's remove (DELETE).
    const isPost = (req) => req.method === 'DELETE' && req.url.endsWith('/groups/7/members/9')
    const emailsOf = (snapshot) =>
      snapshot.detail.status === 'ready' ? snapshot.detail.group.members.map((m) => m.email) : null

    await check(
      'T14a',
      'groups: an older GET released after add + reload cannot undo the add',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groups } = await load(server)
        const firstGet = deferred()
        let gets = 0
        useFakeFetch((req) => {
          if (isPost(req)) return noContent()
          if (isGet(req)) {
            gets += 1
            return gets === 1 ? firstGet.promise : groupBody('G', ['a@x', 'b@x'])
          }
          return json(500, { success: false })
        })
        try {
          groups.openGroup(7)
          await settle()
          expectEqual((await groups.removeMember(9)).status, 'ok', 'add result')
          firstGet.release(groupBody('G', ['a@x']))
          await settle()
          expectEqual(
            JSON.stringify(emailsOf(groups.getGroupDetailSnapshot())),
            JSON.stringify(['a@x', 'b@x']),
            'members after the late first GET',
          )
        } finally {
          groups.closeGroup()
        }
      },
    )

    await check(
      'T14b',
      'groups: a token change clears the group at once and drops the old GET',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groups, auth } = await load(server)
        const getA = deferred()
        const getB = deferred()
        useFakeFetch((req) => (req.auth === 'Bearer fake-a' ? getA.promise : getB.promise))
        try {
          groups.openGroup(7)
          auth.setToken('fake-b')
          expectEqual(
            groups.getGroupDetailSnapshot().detail.status,
            'loading',
            'status after switch',
          )
          getA.release(groupBody('Group of A', ['a@x']))
          await settle()
          expectEqual(
            groups.getGroupDetailSnapshot().detail.status,
            'loading',
            'status after late A',
          )
          getB.release(groupBody('Group of B', ['b@x']))
          await settle()
          const detail = groups.getGroupDetailSnapshot().detail
          expectEqual(
            detail.status === 'ready' && detail.group.groupName,
            'Group of B',
            'group shown',
          )
        } finally {
          groups.closeGroup()
        }
      },
    )

    for (const outcome of ['success', '403']) {
      await check(
        'T14c',
        `groups: A's pending add (${outcome}) does nothing after switching to B`,
        async () => {
          reset({ [KEY]: 'fake-a' })
          const { groups, auth } = await load(server)
          const postA = deferred()
          useFakeFetch((req) => {
            if (isPost(req)) return postA.promise
            return req.auth === 'Bearer fake-a'
              ? groupBody('Group of A', ['a@x'])
              : groupBody('Group of B', ['b@x'])
          })
          try {
            groups.openGroup(7)
            await settle()
            const pending = groups.removeMember(9)
            auth.setToken('fake-b')
            await settle()
            const fetchCount = calls.length
            const counter = groups.getLoadCounter()
            postA.release(outcome === 'success' ? noContent() : forbidden())
            expectEqual((await pending).status, 'stale', 'add result')
            await settle()
            expectEqual(calls.length, fetchCount, 'requests after the stale add')
            expectEqual(groups.getLoadCounter(), counter, 'GET counter')
            const snapshot = groups.getGroupDetailSnapshot()
            expectEqual(snapshot.detail.group?.groupName, 'Group of B', 'group shown')
            expectEqual(snapshot.pendingWrite, false, 'pendingWrite')
          } finally {
            groups.closeGroup()
          }
        },
      )
    }

    await check(
      'T14d',
      'groups: an add sent before leaving and reopening the page is dropped',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groups } = await load(server)
        const post = deferred()
        let gets = 0
        useFakeFetch((req) => {
          if (isPost(req)) return post.promise
          gets += 1
          return groupBody(`G${gets}`, ['a@x'])
        })
        try {
          groups.openGroup(7)
          await settle()
          const pending = groups.removeMember(9)
          groups.closeGroup()
          groups.openGroup(7)
          await settle()
          post.release(noContent())
          expectEqual((await pending).status, 'stale', 'add result')
          await settle()
          expectEqual(gets, 2, 'GETs (first open + reopen only)')
          const snapshot = groups.getGroupDetailSnapshot()
          expectEqual(snapshot.detail.group?.groupName, 'G2', 'group of the reopened page')
          expectEqual(snapshot.pendingWrite, false, 'pendingWrite')
        } finally {
          groups.closeGroup()
        }
      },
    )

    for (const outcome of ['success', '403']) {
      await check(
        'T14e',
        `groups: the reload after an add (${outcome}) is dropped once the page closed`,
        async () => {
          reset({ [KEY]: 'fake-a' })
          const { groups } = await load(server)
          const reloadGet = deferred()
          let gets = 0
          useFakeFetch((req) => {
            if (isPost(req)) return noContent()
            gets += 1
            return gets === 1 ? groupBody('G', ['a@x']) : reloadGet.promise
          })
          try {
            groups.openGroup(7)
            await settle()
            const pending = groups.removeMember(9)
            await settle()
            expectEqual(gets, 2, 'reload GET started')
            groups.closeGroup()
            const before = groups.getGroupDetailSnapshot()
            reloadGet.release(outcome === 'success' ? groupBody('G', ['a@x', 'b@x']) : forbidden())
            expectEqual((await pending).status, 'stale', 'add result')
            await settle()
            const after = groups.getGroupDetailSnapshot()
            expectEqual(after, before, 'snapshot object after the late reload')
            expectEqual(after.detail.status, 'idle', 'status')
            expectEqual(after.pendingWrite, false, 'pendingWrite')
          } finally {
            groups.closeGroup()
          }
        },
      )
    }

    await check(
      'T14f',
      'groups: a second add while one is in flight is busy until its reload ends',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groups } = await load(server)
        const firstPost = deferred()
        const reloadGet = deferred()
        let posts = 0
        let gets = 0
        useFakeFetch((req) => {
          if (isPost(req)) {
            posts += 1
            return posts === 1 ? firstPost.promise : noContent()
          }
          gets += 1
          return gets === 2 ? reloadGet.promise : groupBody('G', ['a@x'])
        })
        try {
          groups.openGroup(7)
          await settle()
          const first = groups.removeMember(9)
          expectEqual(
            (await groups.removeMember(9)).status,
            'busy',
            'second add while POST pending',
          )
          expectEqual(posts, 1, 'POSTs sent')
          expectEqual(
            groups.getGroupDetailSnapshot().pendingWrite,
            true,
            'pendingWrite during POST',
          )
          firstPost.release(noContent())
          await settle()
          expectEqual(gets, 2, 'reload GET started')
          expectEqual(
            groups.getGroupDetailSnapshot().pendingWrite,
            true,
            'pendingWrite during reload',
          )
          expectEqual((await groups.removeMember(9)).status, 'busy', 'second add during reload')
          reloadGet.release(groupBody('G', ['a@x', 'x@x']))
          expectEqual((await first).status, 'ok', 'first add result')
          expectEqual(
            groups.getGroupDetailSnapshot().pendingWrite,
            false,
            'pendingWrite after reload',
          )
          expectEqual((await groups.removeMember(9)).status, 'ok', 'second add afterwards')
          expectEqual(posts, 2, 'POSTs sent in total')
        } finally {
          groups.closeGroup()
        }
      },
    )

    // ---------- T15: transfer / leave / remove (FE-GR-01b, rules B2) ----------

    const isTransfer = (req) =>
      req.method === 'POST' && req.url.endsWith('/groups/7/transfer-leadership')
    const isDelete = (req) => req.method === 'DELETE' && req.url.includes('/groups/7/members/')
    const navigationSpy = () => {
      const spy = () => {
        spy.calls += 1
      }
      spy.calls = 0
      return spy
    }

    await check(
      'T15a',
      'groups: an older GET released after a transfer cannot make A leader again',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groups, groupsApi } = await load(server)
        const firstGet = deferred()
        useFakeFetch((req) => {
          if (isTransfer(req))
            return groupWith(
              'G',
              [
                [1, 'MEMBER'],
                [2, 'LEADER'],
              ],
              1,
            )
          if (isGet(req)) return firstGet.promise
          return json(500, { success: false })
        })
        try {
          groups.openGroup(7)
          await settle()
          expectEqual((await groups.transferLeadership(2)).status, 'ok', 'transfer result')
          firstGet.release(
            groupWith(
              'G',
              [
                [1, 'LEADER'],
                [2, 'MEMBER'],
              ],
              2,
            ),
          )
          await settle()
          const snapshot = groups.getGroupDetailSnapshot()
          expectEqual(groupsApi.isLeaderOf(snapshot.detail.group, 1), false, 'A is leader')
          expectEqual(groupsApi.isLeaderOf(snapshot.detail.group, 2), true, 'B is leader')
          expectEqual(snapshot.pendingWrite, false, 'pendingWrite')
        } finally {
          groups.closeGroup()
        }
      },
    )

    await check(
      'T15b',
      'groups: a leave that ends after switching account never navigates',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groups, auth } = await load(server)
        const leave = deferred()
        useFakeFetch((req) => {
          if (isDelete(req)) return leave.promise
          return req.auth === 'Bearer fake-a'
            ? groupWith(
                'Group of A',
                [
                  [1, 'LEADER'],
                  [2, 'MEMBER'],
                ],
                2,
              )
            : groupWith('Group of B', [[3, 'LEADER']], null)
        })
        const navigate = navigationSpy()
        try {
          groups.openGroup(7)
          await settle()
          const pending = groups.leaveGroup(1, 2, navigate)
          auth.setToken('fake-b')
          await settle()
          const before = groups.getGroupDetailSnapshot()
          leave.release(noContent())
          expectEqual((await pending).status, 'stale', 'leave result')
          await settle()
          expectEqual(navigate.calls, 0, 'navigations')
          expectEqual(groups.getGroupDetailSnapshot(), before, 'snapshot of B')
          expectEqual(before.detail.group?.groupName, 'Group of B', 'group shown')
        } finally {
          groups.closeGroup()
        }
      },
    )

    await check(
      'T15c',
      'groups: STALE_VERSION on leave reloads the group and shows the new successor',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groups } = await load(server)
        let gets = 0
        useFakeFetch((req) => {
          if (isDelete(req)) return stale()
          gets += 1
          return gets === 1
            ? groupWith(
                'G',
                [
                  [1, 'LEADER'],
                  [2, 'MEMBER'],
                  [3, 'MEMBER'],
                ],
                2,
              )
            : groupWith(
                'G',
                [
                  [1, 'LEADER'],
                  [3, 'MEMBER'],
                ],
                3,
              )
        })
        const navigate = navigationSpy()
        try {
          groups.openGroup(7)
          await settle()
          const counter = groups.getLoadCounter()
          const result = await groups.leaveGroup(1, 2, navigate)
          expectEqual(result.status, 'error', 'leave result')
          expectEqual(result.error?.code, 'STALE_VERSION', 'error code')
          expectEqual(groups.getLoadCounter() > counter, true, 'GET counter increased')
          const snapshot = groups.getGroupDetailSnapshot()
          expectEqual(snapshot.detail.group?.successorUserId, 3, 'successor after reload')
          expectEqual(snapshot.pendingWrite, false, 'pendingWrite')
          expectEqual(navigate.calls, 0, 'navigations')
        } finally {
          groups.closeGroup()
        }
      },
    )

    for (const [id, outcome] of [
      ['T15d', '204'],
      ['T15e', 'STALE_VERSION'],
    ]) {
      await check(
        id,
        `groups: a leave (${outcome}) that ends after leaving the page does nothing`,
        async () => {
          reset({ [KEY]: 'fake-a' })
          const { groups } = await load(server)
          const leave = deferred()
          useFakeFetch((req) => {
            if (isDelete(req)) return leave.promise
            return groupWith(
              'G',
              [
                [1, 'MEMBER'],
                [2, 'LEADER'],
              ],
              1,
            )
          })
          const navigate = navigationSpy()
          try {
            groups.openGroup(7)
            await settle()
            const pending = groups.leaveGroup(1, undefined, navigate)
            groups.closeGroup() // e.g. the user went to /tasks
            const fetchCount = calls.length
            const counter = groups.getLoadCounter()
            leave.release(outcome === '204' ? noContent() : stale())
            expectEqual((await pending).status, 'stale', 'leave result')
            await settle()
            expectEqual(navigate.calls, 0, 'navigations')
            expectEqual(calls.length, fetchCount, 'requests after the dropped leave')
            expectEqual(groups.getLoadCounter(), counter, 'GET counter')
            expectEqual(groups.getGroupDetailSnapshot().detail.status, 'idle', 'status')
          } finally {
            groups.closeGroup()
          }
        },
      )
    }

    await check(
      'T15f',
      'groups: leave and remove are busy while a transfer is in flight',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groups } = await load(server)
        const transfer = deferred()
        let gets = 0
        useFakeFetch((req) => {
          if (isTransfer(req)) return transfer.promise
          if (isDelete(req)) return noContent()
          gets += 1
          return groupWith(
            'G',
            [
              [1, 'LEADER'],
              [2, 'MEMBER'],
              [3, 'MEMBER'],
            ],
            2,
          )
        })
        const navigate = navigationSpy()
        try {
          groups.openGroup(7)
          await settle()
          const pending = groups.transferLeadership(2)
          expectEqual(
            (await groups.leaveGroup(1, 2, navigate)).status,
            'busy',
            'leave while transferring',
          )
          expectEqual((await groups.removeMember(3)).status, 'busy', 'remove while transferring')
          expectEqual(calls.filter(isTransfer).length, 1, 'transfer POSTs')
          expectEqual(calls.filter(isDelete).length, 0, 'DELETEs')
          transfer.release(
            groupWith(
              'G',
              [
                [1, 'MEMBER'],
                [2, 'LEADER'],
                [3, 'MEMBER'],
              ],
              1,
            ),
          )
          expectEqual((await pending).status, 'ok', 'transfer result')
          expectEqual(
            groups.getGroupDetailSnapshot().pendingWrite,
            false,
            'pendingWrite right after',
          )
          expectEqual(gets, 1, 'GETs (no reload: the response is applied)')
          expectEqual(navigate.calls, 0, 'navigations')
        } finally {
          groups.closeGroup()
        }
      },
    )

    await check(
      'T15g',
      'groups: the leave dialog names the successor, else email, else a fallback',
      async () => {
        reset()
        const { groupLabels } = await load(server)
        const members = [
          { userId: 1, fullName: 'Anh A', email: 'a@x' },
          { userId: 2, email: 'b@x' },
          { userId: 3 },
        ]
        expectEqual(
          groupLabels.successorNameOf({ successorUserId: 1, members }),
          'Anh A',
          'full name',
        )
        expectEqual(groupLabels.successorNameOf({ successorUserId: 2, members }), 'b@x', 'email')
        expectEqual(
          groupLabels.successorNameOf({ successorUserId: 3, members }),
          'một thành viên khác',
          'no name or email',
        )
        expectEqual(
          groupLabels.successorNameOf({ successorUserId: 9, members }),
          'một thành viên khác',
          'not in members',
        )
      },
    )

    await check('T16a', 'AI: deadline shown and read in the account time zone', async () => {
      reset()
      const { zoned } = await load(server)
      const hcm = 'Asia/Ho_Chi_Minh'
      // demo-flows §6 example: Friday 00:00 +07:00 is 17:00Z the day before.
      expectEqual(
        zoned.toZonedLocalInput('2026-12-03T17:00:00Z', hcm),
        '2026-12-04T00:00',
        'to local',
      )
      expectEqual(
        zoned.fromZonedLocalInput('2026-12-04T00:00', hcm),
        '2026-12-03T17:00:00.000Z',
        'from local',
      )
      expectEqual(zoned.toZonedLocalInput('2026-12-03T17:00:00Z', 'UTC'), '2026-12-03T17:00', 'UTC')
      expectEqual(zoned.toZonedLocalInput('not a date', hcm), '', 'bad instant')
      expectEqual(zoned.fromZonedLocalInput('2026-02-31T10:00', hcm), null, 'no such day')
      expectEqual(zoned.fromZonedLocalInput('2026-12-04T00:00', 'Mars/Base'), null, 'unknown zone')
      expectEqual(zoned.isValidTimeZone(''), false, 'empty zone')
      // DST (America/New_York): 02:30 on 2026-03-08 does not exist; 01:30 on 2026-11-01 happens twice.
      const ny = 'America/New_York'
      expectEqual(zoned.fromZonedLocalInput('2026-03-08T02:30', ny), null, 'DST gap')
      expectEqual(
        zoned.fromZonedLocalInput('2026-11-01T01:30', ny),
        '2026-11-01T05:30:00.000Z',
        'DST overlap → first occurrence (EDT)',
      )
      expectEqual(
        zoned.fromZonedLocalInput('2026-07-01T09:00', ny),
        '2026-07-01T13:00:00.000Z',
        'summer',
      )
    })

    await check(
      'T16b',
      'AI: draft fills the form; absent fields stay empty (no default)',
      async () => {
        reset()
        const { aiDraft } = await load(server)
        const hcm = 'Asia/Ho_Chi_Minh'
        const full = aiDraft.formFromDraft(
          {
            title: 'Ôn thi CSDL',
            deadline: '2026-12-03T17:00:00Z',
            priority: 'HIGH',
            category: 'STUDY',
            estimatedDurationMinutes: 180,
            estimatedDurationGuessed: false,
          },
          hcm,
        )
        expectEqual(full.title, 'Ôn thi CSDL', 'title')
        expectEqual(full.deadline, '2026-12-04T00:00', 'deadline')
        expectEqual(full.durationMinutes, '180', 'duration')
        expectEqual(full.priority, 'HIGH', 'priority')
        expectEqual(full.durationGuessed, false, 'guessed')
        const sparse = aiDraft.formFromDraft(
          { title: 'Đọc sách', estimatedDurationMinutes: 60, estimatedDurationGuessed: true },
          hcm,
        )
        expectEqual(sparse.priority, '', 'priority absent')
        expectEqual(sparse.category, '', 'category absent')
        expectEqual(sparse.deadline, '', 'deadline absent')
        expectEqual(sparse.durationGuessed, true, 'guessed flag')
        const empty = aiDraft.formFromDraft({}, hcm)
        expectEqual(JSON.stringify(empty), JSON.stringify(aiDraft.EMPTY_FORM), 'empty draft')
      },
    )

    await check('T16c', 'AI: form validation and the TaskCreateRequest it builds', async () => {
      reset()
      const { aiDraft } = await load(server)
      const hcm = 'Asia/Ho_Chi_Minh'
      const blank = aiDraft.validateForm(aiDraft.EMPTY_FORM, hcm)
      expectEqual(blank.ok, false, 'empty form rejected')
      expectEqual(
        Object.keys(blank.errors).sort().join(','),
        'category,durationMinutes,priority,title',
        'required fields',
      )
      const form = {
        ...aiDraft.EMPTY_FORM,
        title: '  Ôn thi  ',
        durationMinutes: '150',
        deadline: '2026-12-04T00:00',
        priority: 'HIGH',
        category: 'STUDY',
      }
      const ok = aiDraft.validateForm(form, hcm)
      expectEqual(ok.ok, true, 'valid form')
      expectEqual(
        JSON.stringify(ok.request),
        JSON.stringify({
          title: 'Ôn thi',
          deadline: '2026-12-03T17:00:00.000Z',
          priority: 'HIGH',
          category: 'STUDY',
          estimatedDurationMinutes: 150,
        }),
        'request (no description, trimmed title)',
      )
      for (const bad of ['0', '-5', '1.5', 'abc', '2147483648']) {
        const result = aiDraft.validateForm({ ...form, durationMinutes: bad }, hcm)
        expectEqual(Boolean(result.errors?.durationMinutes), true, `duration ${bad} rejected`)
      }
      const long = aiDraft.validateForm({ ...form, title: 'a'.repeat(256) }, hcm)
      expectEqual(Boolean(long.errors?.title), true, 'title > 255 rejected')
      const noDeadline = aiDraft.validateForm({ ...form, deadline: '', description: ' x ' }, hcm)
      expectEqual(noDeadline.request.deadline, undefined, 'no deadline sent')
      expectEqual(noDeadline.request.description, 'x', 'description trimmed')
      expectEqual(
        JSON.stringify(
          aiDraft.draftErrorsFrom({ estimatedDurationMinutes: 'must be > 0', unknown: 'x' }),
        ),
        JSON.stringify({ durationMinutes: 'must be > 0' }),
        'backend field errors mapped',
      )
    })

    await check('T16d', 'AI: text limit counts code points; blank text is not sent', async () => {
      reset()
      const { aiDraft } = await load(server)
      expectEqual(aiDraft.codePointLength('😀a'), 2, 'emoji = 1')
      expectEqual(aiDraft.parseTextError('   ') !== null, true, 'blank rejected')
      expectEqual(aiDraft.parseTextError('😀'.repeat(1000)), null, '1000 emoji accepted')
      expectEqual(aiDraft.parseTextError('a'.repeat(1001)) !== null, true, '1001 rejected')
    })

    await check(
      'T16e',
      'AI: parse and create send the right requests; 503 is an ApiError',
      async () => {
        reset({ [KEY]: 'tok-a' })
        const { aiApi } = await load(server)
        useFakeFetch(({ url }) =>
          url.endsWith('/ai/tasks/parse')
            ? json(503, { success: false, code: 'AI_UNAVAILABLE', message: 'AI unavailable' })
            : json(201, { success: true, data: { id: 5, title: 'Ôn thi' } }),
        )
        await expectApiError(aiApi.parseTask('Ôn thi'), 503, 'AI_UNAVAILABLE')
        expectEqual(calls[0].method, 'POST', 'parse method')
        expectEqual(calls[0].url, '/api/v1/ai/tasks/parse', 'parse URL')
        expectEqual(calls[0].body, JSON.stringify({ text: 'Ôn thi' }), 'parse body')
        expectEqual(store.get(KEY), 'tok-a', 'session kept on 503')
        const task = await aiApi.createTask({
          title: 'Ôn thi',
          priority: 'HIGH',
          category: 'STUDY',
          estimatedDurationMinutes: 150,
        })
        expectEqual(task.id, 5, 'created task')
        expectEqual(calls[1].url, '/api/v1/tasks', 'create URL')
        expectEqual(calls[1].method, 'POST', 'create method')
        expectEqual(calls.length, 2, 'no other request')
      },
    )

    await check(
      'T16e2',
      'AI: 429 TOO_MANY_REQUESTS (AI-03 limit) is an ApiError and keeps the session',
      async () => {
        reset({ [KEY]: 'tok-a' })
        const { aiApi } = await load(server)
        useFakeFetch(() =>
          json(429, { success: false, code: 'TOO_MANY_REQUESTS', message: 'Too many requests' }),
        )
        await expectApiError(aiApi.parseTask('Ôn thi'), 429, 'TOO_MANY_REQUESTS')
        expectEqual(store.get(KEY), 'tok-a', 'session kept on 429')
        expectEqual(calls.length, 1, 'no retry')
      },
    )

    await check(
      'T16f',
      'AI: a late result after a newer request or a token change is dropped',
      async () => {
        reset({ [KEY]: 'tok-a' })
        const { aiDraft, auth } = await load(server)
        const guard = aiDraft.createRequestGuard()
        const first = guard.begin()
        expectEqual(guard.isCurrent(first), true, 'current')
        const second = guard.begin()
        expectEqual(guard.isCurrent(first), false, 'older request dropped')
        expectEqual(guard.isCurrent(second), true, 'newest kept')
        auth.setToken('tok-b')
        expectEqual(guard.isCurrent(second), false, 'other account dropped')
        const third = guard.begin()
        guard.cancel()
        expectEqual(guard.isCurrent(third), false, 'cancelled (page closed)')
      },
    )

    // ---------- T17: LEADER assignments (FE-AS-01) ----------

    const isList = (req) => req.method === 'GET' && req.url === '/api/v1/assignments?groupId=7'
    const isCreate = (req) => req.method === 'POST' && req.url === '/api/v1/assignments'
    const isRevoke = (req, id) =>
      req.method === 'POST' && req.url === `/api/v1/assignments/${id}/revoke`
    const isGroupGet = (req) => req.method === 'GET' && req.url === '/api/v1/groups/7'
    const assignment = (id, status = 'PENDING') => ({
      id,
      assigneeUserId: 2,
      assignmentStatus: status,
      task: { taskId: id + 100, title: `T${id}`, priority: 'HIGH', taskStatus: 'TODO' },
    })
    const listBody = (...items) => json(200, { success: true, data: items })
    const createdBody = (id) => json(201, { success: true, data: assignment(id) })
    const notFound = () => json(404, { success: false, code: 'RESOURCE_NOT_FOUND', message: 'x' })
    const conflict = (code) => json(409, { success: false, code, message: 'x' })
    const postCount = () => calls.filter((c) => c.method === 'POST').length
    const getCount = (pred) => calls.filter((c) => pred(c)).length
    const NEW_TASK = {
      title: 'Thiết kế ERD',
      priority: 'HIGH',
      category: 'PROJECT',
      estimatedDurationMinutes: 90,
      groupId: 7,
    }
    // Role of user 1 in the group answered by the fake server (user 1 is the signed-in LEADER).
    let myRole = 'LEADER'
    const settleMany = async () => {
      for (let i = 0; i < 6; i += 1) await settle()
    }
    const assignmentCalls = () => calls.filter((c) => c.url.includes('/assignments')).length
    const baseRoutes = (req) => {
      if (isGroupGet(req))
        return groupWith('G', [
          [1, myRole],
          [2, 'MEMBER'],
        ])
      if (isList(req)) return listBody()
      if (isCreate(req)) return createdBody(5)
      return json(500, { success: false })
    }
    /** Opens group 7 and its assignment list as the LEADER; `custom` may answer a request before `baseRoutes`. */
    async function openLeader(custom = () => undefined) {
      reset({ [KEY]: 'fake-a' })
      myRole = 'LEADER'
      const modules = await load(server)
      useFakeFetch((req) => custom(req) ?? baseRoutes(req))
      modules.groups.openGroup(7)
      modules.assignments.openAssignments(7, 1)
      await settle()
      return modules
    }
    const closeAll = ({ assignments, groups }) => {
      assignments.closeAssignments()
      groups.closeGroup()
    }

    await check('T17a', 'assignments: create sends one exact POST /assignments', async () => {
      const m = await openLeader()
      try {
        const deadline = '2026-12-01T03:00:00.000Z'
        const result = await m.assignments.createAssignment(1, { ...NEW_TASK, deadline })
        expectEqual(result.status, 'created', 'status')
        expectEqual(await result.listRefresh, 'ok', 'list refresh')
        const post = calls.find((c) => c.method === 'POST')
        expectEqual(post.url, '/api/v1/assignments', 'URL')
        expectEqual(post.auth, 'Bearer fake-a', 'Authorization')
        const body = JSON.parse(post.body)
        expectEqual(Object.keys(body).sort().join(), 'assigneeUserId,newTask', 'body keys')
        expectEqual(body.assigneeUserId, 1, 'assigneeUserId (the LEADER may assign to self)')
        expectEqual(
          Object.keys(body.newTask).sort().join(),
          'category,deadline,estimatedDurationMinutes,groupId,priority,title',
          'newTask keys',
        )
        expectEqual(body.newTask.title, 'Thiết kế ERD', 'title')
        expectEqual(body.newTask.priority, 'HIGH', 'priority')
        expectEqual(body.newTask.category, 'PROJECT', 'category')
        expectEqual(body.newTask.estimatedDurationMinutes, 90, 'duration')
        expectEqual(body.newTask.groupId, 7, 'groupId')
        expectEqual(body.newTask.deadline, deadline, 'deadline')
        expectEqual(postCount(), 1, 'POSTs')
        const last = calls[calls.length - 1]
        expectEqual(`${last.method} ${last.url}`, 'GET /api/v1/assignments?groupId=7', 'reload')
      } finally {
        closeAll(m)
      }
    })

    await check('T17b', 'assignments: form validation, payload and helper rules', async () => {
      reset()
      const { assignmentsApi: a } = await load(server)
      const form = {
        title: '  Thiết kế ERD ',
        priority: 'HIGH',
        category: 'PROJECT',
        duration: '90',
        deadline: '',
      }
      const ok = a.buildNewTask(form, 7)
      expectEqual(ok.ok, true, 'valid form')
      expectEqual(ok.task.title, 'Thiết kế ERD', 'trimmed title')
      expectEqual('deadline' in ok.task, false, 'no deadline key when empty')
      expectEqual(ok.task.groupId, 7, 'groupId')
      const withDeadline = a.buildNewTask({ ...form, deadline: '2026-12-01T10:00' }, 7)
      expectEqual(
        withDeadline.task.deadline,
        new Date('2026-12-01T10:00').toISOString(),
        'ISO deadline',
      )
      for (const duration of ['', '0', '-1', '1.5', 'abc', '1e3', '2147483648']) {
        const r = a.buildNewTask({ ...form, duration }, 7)
        expectEqual(r.ok === false && typeof r.errors.duration, 'string', `duration "${duration}"`)
      }
      expectEqual(a.buildNewTask({ ...form, duration: '2147483647' }, 7).ok, true, 'int32 max')
      expectEqual(
        a.buildNewTask({ ...form, title: '   ' }, 7).errors?.title !== undefined,
        true,
        'blank title',
      )
      expectEqual(a.buildNewTask({ ...form, title: 'x'.repeat(256) }, 7).ok, false, 'title 256')
      expectEqual(a.buildNewTask({ ...form, title: 'x'.repeat(255) }, 7).ok, true, 'title 255')
      expectEqual(a.buildNewTask({ ...form, priority: '' }, 7).ok, false, 'priority')
      expectEqual(a.buildNewTask({ ...form, category: '' }, 7).ok, false, 'category')
      expectEqual(a.buildNewTask({ ...form, deadline: 'abc' }, 7).ok, false, 'bad deadline')
      const members = [
        { userId: 1, role: 'LEADER', status: 'ACTIVE' },
        { userId: 2, role: 'MEMBER', status: 'ACTIVE' },
        { userId: 3, role: 'MEMBER', status: 'INACTIVE' },
        { role: 'MEMBER', status: 'ACTIVE' },
      ]
      expectEqual(
        a
          .assignableMembers(members)
          .map((m) => m.userId)
          .join(),
        '1,2',
        'assignable members (LEADER included)',
      )
      const row = (id, assignmentStatus) => ({ id, assignmentStatus })
      expectEqual(a.canRevoke(row(5, 'PENDING')), true, 'PENDING')
      expectEqual(a.canRevoke(row(5, 'ACCEPTED')), true, 'ACCEPTED')
      expectEqual(a.canRevoke(row(5, 'DECLINED')), false, 'DECLINED')
      expectEqual(a.canRevoke(row(5, 'REVOKED')), false, 'REVOKED')
      expectEqual(a.canRevoke(row(0, 'PENDING')), false, 'id 0')
      for (const bad of [undefined, null, {}, { id: 0 }, { id: -1 }, { id: 1.5 }, { id: '7' }]) {
        expectEqual(a.isConfirmedAssignment(bad), false, `invalid ${JSON.stringify(bad)}`)
      }
      expectEqual(a.isConfirmedAssignment({ id: 7 }), true, 'valid id')
    })

    await check(
      'T17c',
      'assignments: revoke posts to the assignment id, then reloads',
      async () => {
        let listCalls = 0
        const m = await openLeader((req) => {
          if (isList(req)) {
            listCalls += 1
            return listBody(assignment(5, listCalls === 1 ? 'PENDING' : 'REVOKED'))
          }
          if (isRevoke(req, 5)) return json(200, { success: true, data: assignment(5, 'REVOKED') })
        })
        try {
          expectEqual(
            m.assignments.getAssignmentsSnapshot().list.items[0].assignmentStatus,
            'PENDING',
            'before',
          )
          expectEqual(
            (await m.assignments.revokeAssignment(5, '   ')).status,
            'invalid',
            'blank reason',
          )
          const result = await m.assignments.revokeAssignment(5, '  Đổi người phụ trách  ')
          expectEqual(result.status, 'ok', 'status')
          const post = calls.find((c) => c.method === 'POST')
          expectEqual(post.url, '/api/v1/assignments/5/revoke', 'URL')
          expectEqual(post.body, JSON.stringify({ reason: 'Đổi người phụ trách' }), 'reason body')
          const list = m.assignments.getAssignmentsSnapshot().list
          expectEqual(list.items[0].assignmentStatus, 'REVOKED', 'after')
          expectEqual(m.assignments.getAssignmentsSnapshot().pendingWrite, false, 'pendingWrite')
        } finally {
          closeAll(m)
        }
      },
    )

    await check('T17d', 'assignments: a create sent before a token change is dropped', async () => {
      const post = deferred()
      const m = await openLeader((req) => (isCreate(req) ? post.promise : undefined))
      try {
        const pending = m.assignments.createAssignment(2, NEW_TASK)
        m.auth.setToken('fake-b')
        await settle()
        const sent = calls.length
        post.release(createdBody(5))
        expectEqual((await pending).status, 'stale', 'result')
        await settle()
        expectEqual(calls.length, sent, 'requests after the stale create')
        expectEqual(m.assignments.getAssignmentsSnapshot().pendingWrite, false, 'pendingWrite')
      } finally {
        closeAll(m)
      }
    })

    await check(
      'T17e',
      'assignments: a late list of another group or a closed panel is dropped',
      async () => {
        const m = await openLeader()
        try {
          const slow = deferred()
          useFakeFetch((req) =>
            req.url === '/api/v1/assignments?groupId=7' ? slow.promise : listBody(assignment(9)),
          )
          void m.assignments.refreshAssignments()
          m.assignments.openAssignments(8, 1)
          await settle()
          slow.release(listBody(assignment(1)))
          await settle()
          const list = m.assignments.getAssignmentsSnapshot().list
          expectEqual(list.items.map((i) => i.id).join(), '9', 'items of the open group only')
          m.assignments.closeAssignments()
          expectEqual(m.assignments.getAssignmentsSnapshot().list.status, 'idle', 'closed')
        } finally {
          closeAll(m)
        }
      },
    )

    await check(
      'T17f',
      'assignments: 403 clears the list and drops pending results before the group reload',
      async () => {
        const lateList = deferred()
        let lists = 0
        let atReload = null
        let m
        m = await openLeader((req) => {
          if (isList(req)) {
            lists += 1
            return lists === 1 ? listBody(assignment(5)) : lateList.promise
          }
          if (isRevoke(req, 5)) return forbidden()
          if (isGroupGet(req) && m) {
            const { list } = m.assignments.getAssignmentsSnapshot()
            atReload = `${list.status}:${list.items.length}`
          }
        })
        try {
          const groupGets = getCount(isGroupGet)
          myRole = 'MEMBER'
          const refresh = m.assignments.refreshAssignments()
          const result = await m.assignments.revokeAssignment(5, 'Lý do thu hồi')
          expectEqual(result.kind, 'forbidden', 'kind')
          expectEqual(getCount(isGroupGet), groupGets + 1, 'group reloaded once')
          expectEqual(atReload, 'forbidden:0', 'list state when the group reload started')
          lateList.release(listBody(assignment(5)))
          await refresh
          await settle()
          const list = m.assignments.getAssignmentsSnapshot().list
          expectEqual(`${list.status}:${list.items.length}`, 'forbidden:0', 'late list ignored')
          expectEqual(m.assignments.getAssignmentsSnapshot().pendingWrite, false, 'pendingWrite')
        } finally {
          closeAll(m)
        }
      },
    )

    await check(
      'T17g',
      'assignments: 403 on the list clears it and reloads the group',
      async () => {
        reset({ [KEY]: 'fake-a' })
        myRole = 'MEMBER'
        const m = await load(server)
        useFakeFetch((req) => (isList(req) ? forbidden() : baseRoutes(req)))
        m.groups.openGroup(7)
        m.assignments.openAssignments(7, 1)
        await settle()
        try {
          const { list } = m.assignments.getAssignmentsSnapshot()
          expectEqual(`${list.status}:${list.items.length}`, 'forbidden:0', 'list')
          expectEqual(getCount(isGroupGet), 2, 'group GETs (open + permission refresh)')
        } finally {
          closeAll(m)
        }
      },
    )

    await check(
      'T17h',
      'assignments: 409 on create reloads the list, then reports the conflict',
      async () => {
        const m = await openLeader((req) =>
          isCreate(req) ? conflict('ASSIGNMENT_ALREADY_ACTIVE') : undefined,
        )
        try {
          const before = getCount(isList)
          const result = await m.assignments.createAssignment(2, NEW_TASK)
          expectEqual(result.status, 'error', 'status')
          expectEqual(result.error.status, 409, 'HTTP status')
          expectEqual(result.error.code, 'ASSIGNMENT_ALREADY_ACTIVE', 'code')
          expectEqual(getCount(isList), before + 1, 'list reloaded before the result')
          expectEqual(m.assignments.getAssignmentsSnapshot().pendingWrite, false, 'pendingWrite')
        } finally {
          closeAll(m)
        }
      },
    )

    const unconfirmedCases = [
      ['201 with an unreadable body', () => new Response('<html>oops', { status: 201 })],
      ['201 with an empty body', () => new Response('', { status: 201 })],
      ['204', () => new Response(null, { status: 204 })],
      ['201 with null data', () => json(201, { success: true, data: null })],
      ['201 without an id', () => json(201, { success: true, data: {} })],
      ['201 with id 0', () => json(201, { success: true, data: { id: 0 } })],
      ['201 with a string id', () => json(201, { success: true, data: { id: '7' } })],
      ['201 with a fractional id', () => json(201, { success: true, data: { id: 1.5 } })],
      ['POST 502 (JSON)', () => json(502, { success: false, code: 'BAD_GATEWAY', message: 'x' })],
      ['POST 502 (not JSON)', () => new Response('Bad Gateway', { status: 502 })],
      ['POST 500', () => json(500, { success: false, code: 'INTERNAL_ERROR', message: 'x' })],
      ['network failure', () => Promise.reject(new TypeError('fetch failed'))],
    ]
    for (const [name, reply] of unconfirmedCases) {
      await check(
        'T17i',
        `assignments: ${name} is unconfirmed and a refresh never resends`,
        async () => {
          const m = await openLeader((req) => (isCreate(req) ? reply() : undefined))
          try {
            const result = await m.assignments.createAssignment(2, NEW_TASK)
            expectEqual(result.status, 'unconfirmed', 'status')
            expectEqual(postCount(), 1, 'POSTs after the create')
            expectEqual(m.assignments.getAssignmentsSnapshot().pendingWrite, false, 'pendingWrite')
            const gets = getCount((c) => c.method === 'GET')
            for (let i = 0; i < 3; i += 1) {
              expectEqual(await m.assignments.refreshAssignments(), 'ok', 'refresh')
            }
            expectEqual(postCount(), 1, 'POSTs after three refreshes')
            expectEqual(
              getCount((c) => c.method === 'GET'),
              gets + 3,
              'GETs sent by the refreshes',
            )
            // A manual retry is a new, deliberate create with the same fields.
            await m.assignments.createAssignment(2, NEW_TASK)
            expectEqual(postCount(), 2, 'POSTs after a manual retry')
            const [first, second] = calls.filter((c) => c.method === 'POST')
            expectEqual(
              JSON.stringify(JSON.parse(second.body)),
              JSON.stringify(JSON.parse(first.body)),
              'retry body',
            )
          } finally {
            closeAll(m)
          }
        },
      )
    }

    await check(
      'T17j',
      'assignments: a valid POST id is reported at once; the list reload is separate',
      async () => {
        const reload = deferred()
        let created = false
        const m = await openLeader((req) => {
          if (isCreate(req)) {
            created = true
            return createdBody(5)
          }
          if (isList(req) && created) return reload.promise
        })
        try {
          const result = await m.assignments.createAssignment(2, NEW_TASK)
          expectEqual(result.status, 'created', 'create confirmed while the list GET is pending')
          const snapshot = m.assignments.getAssignmentsSnapshot()
          expectEqual(snapshot.listPending, true, 'list GET pending')
          expectEqual(snapshot.pendingWrite, false, 'pendingWrite')
          expectEqual(
            (await m.assignments.createAssignment(2, NEW_TASK)).status,
            'busy',
            'a new create waits for the list GET',
          )
          expectEqual(postCount(), 1, 'POSTs while the list GET is pending')
          reload.release(json(500, { success: false, code: 'X', message: 'x' }))
          expectEqual(await result.listRefresh, 'error', 'list refresh outcome')
          expectEqual(m.assignments.getAssignmentsSnapshot().list.status, 'error', 'list status')
          expectEqual(m.assignments.getAssignmentsSnapshot().listPending, false, 'listPending')
          expectEqual(await m.assignments.refreshAssignments(), 'error', 'refresh while failing')
          expectEqual(await m.assignments.refreshAssignments(), 'error', 'refresh again')
          expectEqual(postCount(), 1, 'POSTs after the failed refreshes')
          created = false
          expectEqual(await m.assignments.refreshAssignments(), 'ok', 'refresh once the list loads')
          expectEqual(m.assignments.getAssignmentsSnapshot().list.status, 'ready', 'list status')
          expectEqual(postCount(), 1, 'POSTs in total')
        } finally {
          closeAll(m)
        }
      },
    )

    await check(
      'T17k',
      'assignments: a second write or a refresh during a write is busy',
      async () => {
        const post = deferred()
        const m = await openLeader((req) => (isCreate(req) ? post.promise : undefined))
        try {
          const first = m.assignments.createAssignment(2, NEW_TASK)
          expectEqual((await m.assignments.createAssignment(2, NEW_TASK)).status, 'busy', 'create')
          expectEqual((await m.assignments.revokeAssignment(5, 'Lý do')).status, 'busy', 'revoke')
          expectEqual(await m.assignments.refreshAssignments(), 'busy', 'refresh')
          expectEqual(postCount(), 1, 'POSTs')
          post.release(createdBody(5))
          expectEqual((await first).status, 'created', 'first create')
          expectEqual(postCount(), 1, 'POSTs after release')
        } finally {
          closeAll(m)
        }
      },
    )

    for (const [name, listReply, kind, reloadsGroup] of [
      ['the row is gone from a loadable list', () => listBody(), 'assignment-missing', false],
      ['the list is 404 (group gone)', () => notFound(), 'group-missing', true],
      ['the list is 403 (access lost)', () => forbidden(), 'forbidden', true],
      ['the row is still listed', () => listBody(assignment(5)), 'other', false],
    ]) {
      await check('T17l', `assignments: revoke 404, ${name} → ${kind}`, async () => {
        let lists = 0
        const m = await openLeader((req) => {
          if (isList(req)) {
            lists += 1
            return lists === 1 ? listBody(assignment(5)) : listReply()
          }
          if (isRevoke(req, 5)) return notFound()
        })
        try {
          const groupGets = getCount(isGroupGet)
          myRole = 'MEMBER'
          const result = await m.assignments.revokeAssignment(5, 'Lý do')
          expectEqual(result.status, 'error', 'status')
          expectEqual(result.kind, kind, 'kind')
          expectEqual(getCount(isGroupGet), groupGets + (reloadsGroup ? 1 : 0), 'group reloads')
          const { list } = m.assignments.getAssignmentsSnapshot()
          if (reloadsGroup)
            expectEqual(`${list.status}:${list.items.length}`, 'forbidden:0', 'list')
          expectEqual(m.assignments.getAssignmentsSnapshot().pendingWrite, false, 'pendingWrite')
        } finally {
          closeAll(m)
        }
      })
    }

    await check(
      'T17m',
      'assignments: revoke 409 reloads the list and reports a conflict',
      async () => {
        const m = await openLeader((req) =>
          isRevoke(req, 5) ? conflict('DATA_CONFLICT') : undefined,
        )
        try {
          const before = getCount(isList)
          const result = await m.assignments.revokeAssignment(5, 'Lý do')
          expectEqual(result.kind, 'conflict', 'kind')
          expectEqual(getCount(isList), before + 1, 'list reloaded')
        } finally {
          closeAll(m)
        }
      },
    )

    for (const [name, recheckReply, unlocks] of [
      [
        'the group says MEMBER',
        () =>
          groupWith('G', [
            [1, 'MEMBER'],
            [2, 'LEADER'],
          ]),
        false,
      ],
      [
        'the user leads a different group',
        () =>
          json(200, {
            success: true,
            data: {
              id: 8,
              groupName: 'Other',
              members: [{ userId: 1, email: 'u1@x', role: 'LEADER', status: 'ACTIVE' }],
            },
          }),
        false,
      ],
      ['the group GET fails', () => json(500, { success: false, code: 'X', message: 'x' }), false],
      [
        'the group says ACTIVE LEADER',
        () =>
          groupWith('G', [
            [1, 'LEADER'],
            [2, 'MEMBER'],
          ]),
        true,
      ],
    ]) {
      await check(
        'T17o',
        `assignments: after 403, nothing is sent until the group recheck (${name})`,
        async () => {
          const recheck = deferred()
          let groupGets = 0
          const m = await openLeader((req) => {
            if (isGroupGet(req)) {
              groupGets += 1
              if (groupGets === 2) return recheck.promise
            }
            if (isRevoke(req, 5)) return forbidden()
          })
          try {
            myRole = 'MEMBER' // any later group GET (not the pending recheck) says MEMBER
            const revoked = await m.assignments.revokeAssignment(5, 'Lý do')
            expectEqual(revoked.kind, 'forbidden', 'revoke result')
            expectEqual(groupGets, 2, 'recheck group GET started')
            const { list } = m.assignments.getAssignmentsSnapshot()
            expectEqual(`${list.status}:${list.items.length}`, 'forbidden:0', 'list')
            // The role recheck is pending: GET, create and revoke are all locked and send nothing.
            const sent = calls.length
            expectEqual(await m.assignments.refreshAssignments(), 'locked', 'refresh')
            expectEqual(
              (await m.assignments.createAssignment(2, NEW_TASK)).status,
              'locked',
              'create',
            )
            expectEqual(
              (await m.assignments.revokeAssignment(5, 'Lý do')).status,
              'locked',
              'revoke',
            )
            expectEqual(calls.length, sent, 'requests while the recheck is pending')
            recheck.release(recheckReply())
            await settleMany()
            const lists = getCount(isList)
            if (unlocks) {
              const after = m.assignments.getAssignmentsSnapshot().list
              expectEqual(after.status, 'ready', 'list reloaded after the LEADER was confirmed')
              expectEqual(await m.assignments.refreshAssignments(), 'ok', 'refresh after unlock')
              expectEqual(getCount(isList), lists + 1, 'GETs after unlock')
            } else {
              const before = assignmentCalls()
              const after = m.assignments.getAssignmentsSnapshot().list
              expectEqual(`${after.status}:${after.items.length}`, 'forbidden:0', 'still locked')
              expectEqual(
                (await m.assignments.createAssignment(2, NEW_TASK)).status,
                'locked',
                'create',
              )
              expectEqual(
                (await m.assignments.revokeAssignment(5, 'Lý do')).status,
                'locked',
                'revoke',
              )
              expectEqual(assignmentCalls(), before, 'assignment requests while still locked')
            }
            expectEqual(postCount(), 1, 'POSTs (only the 403 revoke)')
          } finally {
            closeAll(m)
          }
        },
      )
    }

    await check('T17p', 'assignments: a new create waits while a list GET is pending', async () => {
      const slow = deferred()
      const m = await openLeader()
      try {
        useFakeFetch((req) => (isList(req) ? slow.promise : baseRoutes(req)))
        const refresh = m.assignments.refreshAssignments()
        expectEqual(m.assignments.getAssignmentsSnapshot().listPending, true, 'listPending')
        expectEqual((await m.assignments.createAssignment(2, NEW_TASK)).status, 'busy', 'create')
        expectEqual(postCount(), 0, 'POSTs while the list GET is pending')
        slow.release(listBody())
        expectEqual(await refresh, 'ok', 'refresh')
        expectEqual((await m.assignments.createAssignment(2, NEW_TASK)).status, 'created', 'create')
        expectEqual(postCount(), 1, 'POSTs after the list GET ended')
      } finally {
        closeAll(m)
      }
    })

    await check(
      'T17n',
      'assignments: closing the panel or another group drops the create',
      async () => {
        const post = deferred()
        const m = await openLeader((req) => (isCreate(req) ? post.promise : undefined))
        try {
          const sent = postCount()
          expectEqual(
            (await m.assignments.createAssignment(2, { ...NEW_TASK, groupId: 8 })).status,
            'stale',
            'task for another group',
          )
          expectEqual(postCount(), sent, 'no POST for another group')
          const pending = m.assignments.createAssignment(2, NEW_TASK)
          m.assignments.closeAssignments()
          const afterClose = calls.length
          post.release(createdBody(5))
          expectEqual((await pending).status, 'stale', 'result after close')
          await settle()
          expectEqual(calls.length, afterClose, 'requests after close')
          expectEqual(m.assignments.getAssignmentsSnapshot().list.status, 'idle', 'list')
        } finally {
          closeAll(m)
        }
      },
    )

    // ---------- T19: pending assignment inbox (FE-AS-02) ----------

    const isInbox = (req) =>
      req.method === 'GET' && req.url === '/api/v1/assignments?status=PENDING'
    const isAccept = (req, id) =>
      req.method === 'POST' && req.url === `/api/v1/assignments/${id}/accept`
    const isDecline = (req, id) =>
      req.method === 'POST' && req.url === `/api/v1/assignments/${id}/decline`
    const inboxItem = (id, taskVersion = 1, groupId = 7) => ({
      id,
      assigneeUserId: 1,
      assignmentStatus: 'PENDING',
      task: {
        taskId: id + 100,
        groupId,
        title: `T${id}`,
        priority: 'HIGH',
        taskStatus: 'TODO',
        taskVersion,
      },
    })
    const taskDetailBody = (_groupId, taskId, taskVersion = 1, title = `T${taskId - 100}`) =>
      json(200, {
        success: true,
        data: {
          id: taskId,
          title,
          description: `Description for ${title}`,
          priority: 'HIGH',
          status: 'TODO',
          estimatedDurationMinutes: 45,
          taskVersion,
          category: 'WORK',
        },
      })
    const isTaskDetailGet = (req) =>
      req.method === 'GET' ? /^\/api\/v1\/groups\/(\d+)\/tasks\/(\d+)$/.exec(req.url) : null
    const answered = (id, status) =>
      json(200, { success: true, data: { ...inboxItem(id), assignmentStatus: status } })
    const serverError = () => json(500, { success: false, code: 'INTERNAL_ERROR', message: 'x' })
    const inboxGets = () => calls.filter(isInbox).length
    const inboxIds = (m) =>
      m.inbox
        .getInboxSnapshot()
        .items.map((i) => i.id)
        .join()
    /** Opens the inbox as fake-a; `custom` may answer a request before the default list [5, 6]. */
    async function openInboxAs(custom = () => undefined) {
      reset({ [KEY]: 'fake-a' })
      const modules = await load(server)
      useFakeFetch((req) => {
        const overridden = custom(req)
        if (overridden !== undefined) return overridden
        if (isInbox(req)) return listBody(inboxItem(5), inboxItem(6))
        const match = isTaskDetailGet(req)
        if (match) return taskDetailBody(Number(match[1]), Number(match[2]))
        return serverError()
      })
      modules.inbox.openInbox()
      await settleMany()
      return modules
    }

    await check('T19a', 'inbox: exact GET, accept and decline use the assignment id', async () => {
      const m = await openInboxAs((req) => {
        if (isAccept(req, 5)) return answered(5, 'ACCEPTED')
        if (isDecline(req, 6)) return answered(6, 'DECLINED')
      })
      try {
        expectEqual(calls[0].url, '/api/v1/assignments?status=PENDING', 'GET URL (no groupId)')
        expectEqual(calls[0].auth, 'Bearer fake-a', 'GET Authorization')
        expectEqual(inboxIds(m), '5,6', 'items')
        expectEqual(await m.inbox.openPendingDetail(5), true, 'detail loaded before accept')
        expectEqual((await m.inbox.acceptInboxAssignment(5)).status, 'ok', 'accept')
        const accept = calls.find((c) => c.method === 'POST')
        expectEqual(accept.url, '/api/v1/assignments/5/accept', 'accept URL (id 5, not taskId 105)')
        expectEqual(
          accept.body,
          JSON.stringify({ taskVersion: 1 }),
          'accept sends displayed taskVersion',
        )
        expectEqual(accept.auth, 'Bearer fake-a', 'accept Authorization')
        const declined = await m.inbox.declineInboxAssignment(6, '  Đang bận thi  ')
        expectEqual(declined.status, 'ok', 'decline')
        const decline = calls.filter((c) => c.method === 'POST')[1]
        expectEqual(decline.url, '/api/v1/assignments/6/decline', 'decline URL')
        expectEqual(decline.body, JSON.stringify({ reason: 'Đang bận thi' }), 'decline body')
        expectEqual(postCount(), 2, 'POSTs')
        expectEqual(inboxIds(m), '', 'both removed after confirmed success')
      } finally {
        m.inbox.closeInbox()
      }
    })

    await check(
      'T19b',
      'inbox: a blank decline reason is rejected before any request',
      async () => {
        const m = await openInboxAs((req) =>
          isDecline(req, 5) ? answered(5, 'DECLINED') : undefined,
        )
        try {
          expectEqual(m.assignmentsApi.normalizeDeclineReason('  x y '), 'x y', 'trimmed')
          expectEqual(m.assignmentsApi.normalizeDeclineReason(' \n\t '), null, 'blank')
          for (const blank of ['', '   ', '\n\t ']) {
            expectEqual(
              (await m.inbox.declineInboxAssignment(5, blank)).status,
              'invalid',
              'status',
            )
          }
          expectEqual(postCount(), 0, 'POSTs for a blank reason')
          expectEqual(inboxIds(m), '5,6', 'items untouched')
          expectEqual((await m.inbox.declineInboxAssignment(5, ' vì lý do ')).status, 'ok', 'valid')
          expectEqual(postCount(), 1, 'POSTs')
        } finally {
          m.inbox.closeInbox()
        }
      },
    )

    await check('T19c', 'inbox: an item is busy during its POST and never sent twice', async () => {
      const post = deferred()
      const m = await openInboxAs((req) => (isAccept(req, 5) ? post.promise : undefined))
      try {
        expectEqual(await m.inbox.openPendingDetail(5), true, 'detail loaded')
        const pending = m.inbox.acceptInboxAssignment(5)
        expectEqual(m.inbox.getInboxSnapshot().busyIds.join(), '5', 'busyIds during the POST')
        expectEqual(inboxIds(m), '5,6', 'item stays until the POST is confirmed')
        expectEqual((await m.inbox.acceptInboxAssignment(5)).status, 'ignored', 'second accept')
        expectEqual((await m.inbox.declineInboxAssignment(5, 'x')).status, 'ignored', 'decline')
        expectEqual(postCount(), 1, 'POSTs while busy')
        post.release(answered(5, 'ACCEPTED'))
        expectEqual((await pending).status, 'ok', 'result')
        expectEqual(m.inbox.getInboxSnapshot().busyIds.length, 0, 'busyIds after')
        expectEqual(inboxIds(m), '6', 'item removed after confirmed success')
      } finally {
        m.inbox.closeInbox()
      }
    })

    await check(
      'T19d',
      'inbox: 409 reloads with GET; re-enabled only if still PENDING',
      async () => {
        for (const [after, outcome, ids] of [
          [[inboxItem(5), inboxItem(6)], 'pending', '5,6'],
          [[inboxItem(6)], 'gone', '6'],
        ]) {
          let gets = 0
          const m = await openInboxAs((req) => {
            if (isAccept(req, 5)) return conflict('DATA_CONFLICT')
            if (isInbox(req)) {
              gets += 1
              return gets === 1 ? listBody(inboxItem(5), inboxItem(6)) : listBody(...after)
            }
          })
          try {
            expectEqual(await m.inbox.openPendingDetail(5), true, 'detail loaded before accept')
            const result = await m.inbox.acceptInboxAssignment(5)
            expectEqual(result.status, 'recovered', 'status')
            expectEqual(result.outcome, outcome, 'outcome')
            expectEqual(inboxIds(m), ids, 'items after the reload')
            expectEqual(
              m.inbox.getInboxSnapshot().lockedIds.length,
              0,
              'lockedIds after the reload',
            )
            expectEqual(postCount(), 1, 'POSTs (never replayed)')
            expectEqual(inboxGets(), 2, 'GETs')
          } finally {
            m.inbox.closeInbox()
          }
        }
      },
    )

    await check(
      'T19e',
      'inbox: 409 and a failed reload keep the item locked until a GET confirms',
      async () => {
        let mode = 'ok'
        const m = await openInboxAs((req) => {
          if (isAccept(req, 5)) return conflict('DATA_CONFLICT')
          if (isInbox(req) && mode === 'fail') return serverError()
        })
        try {
          expectEqual(await m.inbox.openPendingDetail(5), true, 'detail loaded before accept')
          mode = 'fail'
          const result = await m.inbox.acceptInboxAssignment(5)
          expectEqual(result.status, 'recovered', 'status')
          expectEqual(result.outcome, 'unknown', 'outcome')
          let snap = m.inbox.getInboxSnapshot()
          expectEqual(snap.lockedIds.join(), '5', 'locked')
          expectEqual(snap.status, 'error', 'list status')
          const again = await m.inbox.acceptInboxAssignment(5)
          expectEqual(again.status, 'ignored', 'accept while locked')
          const decline = await m.inbox.declineInboxAssignment(5, 'x')
          expectEqual(decline.status, 'ignored', 'decline while locked')
          expectEqual(await m.inbox.refreshInbox(), 'error', 'retry GET fails again')
          expectEqual(m.inbox.getInboxSnapshot().lockedIds.join(), '5', 'still locked')
          mode = 'ok'
          expectEqual(await m.inbox.refreshInbox(), 'ok', 'retry GET')
          snap = m.inbox.getInboxSnapshot()
          expectEqual(snap.lockedIds.length, 0, 'unlocked: still PENDING')
          expectEqual(snap.status, 'ready', 'ready')
          expectEqual(postCount(), 1, 'POSTs (never replayed)')
        } finally {
          m.inbox.closeInbox()
        }
      },
    )

    await check('T19f', 'inbox: a GET sent before an account switch is dropped', async () => {
      const slow = deferred()
      let first = true
      const m = await openInboxAs((req) => {
        if (isInbox(req) && req.auth === 'Bearer fake-a' && first) {
          first = false
          return slow.promise
        }
        if (isInbox(req) && req.auth === 'Bearer fake-b') return listBody(inboxItem(7))
      })
      try {
        m.auth.setToken('fake-b')
        await settleMany()
        expectEqual(inboxIds(m), '7', "account b's list")
        slow.release(listBody(inboxItem(99)))
        await settleMany()
        expectEqual(inboxIds(m), '7', 'late list of account a ignored')
        // A late failure is ignored too.
        const slowFail = deferred()
        useFakeFetch((req) =>
          req.auth === 'Bearer fake-b' ? listBody(inboxItem(7)) : slowFail.promise,
        )
        m.auth.setToken('fake-c')
        m.auth.setToken('fake-b')
        await settleMany()
        slowFail.release(serverError())
        await settleMany()
        expectEqual(m.inbox.getInboxSnapshot().status, 'ready', 'late failure ignored')
        expectEqual(inboxIds(m), '7', 'list after the late failure')
      } finally {
        m.inbox.closeInbox()
      }
    })

    await check('T19g', 'inbox: a POST sent before an account switch is dropped', async () => {
      for (const reply of [() => answered(5, 'ACCEPTED'), () => conflict('DATA_CONFLICT')]) {
        const post = deferred()
        const m = await openInboxAs((req) => {
          if (isAccept(req, 5)) return post.promise
          if (isInbox(req) && req.auth === 'Bearer fake-b') return listBody(inboxItem(7))
        })
        try {
          expectEqual(await m.inbox.openPendingDetail(5), true, 'detail loaded')
          const pending = m.inbox.acceptInboxAssignment(5)
          m.auth.setToken('fake-b')
          await settleMany()
          const sent = calls.length
          post.release(reply())
          expectEqual((await pending).status, 'stale', 'result')
          await settleMany()
          expectEqual(calls.length, sent, 'no request after the stale POST (no recovery GET)')
          expectEqual(inboxIds(m), '7', "account b's list untouched")
          expectEqual(m.inbox.getInboxSnapshot().busyIds.length, 0, 'busyIds')
        } finally {
          m.inbox.closeInbox()
        }
      }
    })

    await check('T19h', 'inbox: leaving the page drops GET and POST results', async () => {
      const slow = deferred()
      const m = await openInboxAs((req) =>
        isInbox(req) && inboxGets() > 1 ? slow.promise : undefined,
      )
      try {
        const refresh = m.inbox.refreshInbox()
        m.inbox.closeInbox()
        slow.release(listBody(inboxItem(99)))
        expectEqual(await refresh, 'stale', 'GET after leaving')
        expectEqual(m.inbox.getInboxSnapshot().status, 'idle', 'state cleared')
        expectEqual(inboxIds(m), '', 'no items')
      } finally {
        m.inbox.closeInbox()
      }
      for (const reply of [() => answered(5, 'ACCEPTED'), () => conflict('DATA_CONFLICT')]) {
        const post = deferred()
        const m2 = await openInboxAs((req) => (isAccept(req, 5) ? post.promise : undefined))
        try {
          expectEqual(await m2.inbox.openPendingDetail(5), true, 'detail loaded before accept')
          const pending = m2.inbox.acceptInboxAssignment(5)
          m2.inbox.closeInbox()
          const sent = calls.length
          post.release(reply())
          expectEqual((await pending).status, 'stale', 'POST after leaving')
          await settleMany()
          expectEqual(calls.length, sent, 'no request after leaving (no recovery GET)')
          expectEqual(m2.inbox.getInboxSnapshot().status, 'idle', 'state cleared')
        } finally {
          m2.inbox.closeInbox()
        }
      }
    })

    await check(
      'T19i',
      'inbox: an older GET does not restore an item removed meanwhile',
      async () => {
        const slow = deferred()
        const post = deferred()
        const m = await openInboxAs((req) => {
          if (isInbox(req) && inboxGets() > 1) return slow.promise
          if (isAccept(req, 5)) return post.promise
        })
        try {
          expectEqual(await m.inbox.openPendingDetail(5), true, 'detail loaded before accept')
          const refresh = m.inbox.refreshInbox()
          const pending = m.inbox.acceptInboxAssignment(5)
          post.release(answered(5, 'ACCEPTED'))
          expectEqual((await pending).status, 'ok', 'accept')
          expectEqual(inboxIds(m), '6', 'removed')
          slow.release(listBody(inboxItem(5), inboxItem(6)))
          expectEqual(await refresh, 'ok', 'older GET')
          expectEqual(inboxIds(m), '6', 'the older GET did not bring item 5 back')
          expectEqual(postCount(), 1, 'POSTs')
        } finally {
          m.inbox.closeInbox()
        }
      },
    )

    await check(
      'T19j',
      'inbox: decline 409 and a failed GET lock the item; no second POST until a GET confirms',
      async () => {
        for (const reloadAfter of ['pending', 'gone']) {
          let getMode = 'ok'
          const m = await openInboxAs((req) => {
            if (isDecline(req, 5)) return conflict('DATA_CONFLICT')
            if (isInbox(req) && getMode === 'fail') return serverError()
            if (isInbox(req) && getMode === 'gone') return listBody(inboxItem(6))
          })
          try {
            getMode = 'fail'
            const result = await m.inbox.declineInboxAssignment(5, 'Đang bận')
            expectEqual(result.status, 'recovered', 'status')
            expectEqual(result.outcome, 'unknown', 'outcome')
            expectEqual(m.inbox.getInboxSnapshot().lockedIds.join(), '5', 'locked')
            expectEqual(inboxIds(m), '5,6', 'item kept (not removed, not actionable)')
            for (let i = 0; i < 2; i += 1) {
              const again = await m.inbox.declineInboxAssignment(5, 'Đang bận')
              expectEqual(again.status, 'ignored', 'decline while locked')
              expectEqual((await m.inbox.acceptInboxAssignment(5)).status, 'ignored', 'accept')
            }
            expectEqual(postCount(), 1, 'POSTs while locked')
            expectEqual(await m.inbox.refreshInbox(), 'error', 'retry GET fails')
            expectEqual(m.inbox.getInboxSnapshot().lockedIds.join(), '5', 'still locked')
            getMode = reloadAfter === 'gone' ? 'gone' : 'ok'
            expectEqual(await m.inbox.refreshInbox(), 'ok', 'retry GET')
            expectEqual(m.inbox.getInboxSnapshot().lockedIds.length, 0, 'unlocked')
            expectEqual(inboxIds(m), reloadAfter === 'gone' ? '6' : '5,6', 'items')
            expectEqual(postCount(), 1, 'POSTs (never replayed automatically)')
          } finally {
            m.inbox.closeInbox()
          }
        }
      },
    )

    await check(
      'T19k',
      'inbox: decline 404, 5xx, network error and unreadable 2xx lock the item and only GET',
      async () => {
        const failures = {
          404: () => notFound(),
          500: () => serverError(),
          network: () => {
            throw new TypeError('network down')
          },
          unreadable: () => new Response('<html>not json</html>', { status: 200 }),
        }
        for (const [name, failure] of Object.entries(failures)) {
          let getMode = 'ok'
          const m = await openInboxAs((req) => {
            if (isDecline(req, 5)) return failure()
            if (isInbox(req) && getMode === 'fail') return serverError()
          })
          try {
            getMode = 'fail'
            const result = await m.inbox.declineInboxAssignment(5, 'Đang bận')
            expectEqual(result.status, 'recovered', `${name}: status`)
            expectEqual(result.outcome, 'unknown', `${name}: outcome`)
            expectEqual(m.inbox.getInboxSnapshot().lockedIds.join(), '5', `${name}: locked`)
            const again = await m.inbox.declineInboxAssignment(5, 'Đang bận')
            expectEqual(again.status, 'ignored', `${name}: decline while locked`)
            expectEqual(postCount(), 1, `${name}: POSTs`)
            expectEqual(inboxGets(), 2, `${name}: GETs (initial + recovery)`)
            getMode = 'ok'
            expectEqual(await m.inbox.refreshInbox(), 'ok', `${name}: retry GET`)
            expectEqual(m.inbox.getInboxSnapshot().lockedIds.length, 0, `${name}: unlocked`)
            expectEqual(postCount(), 1, `${name}: POSTs after the retry GET`)
          } finally {
            m.inbox.closeInbox()
          }
        }
      },
    )

    await check(
      'T18a',
      'forgotPassword: POST /auth/password/forgot {email}, no token, 202 → void',
      async () => {
        reset()
        const { authApi } = await load(server)
        useFakeFetch(() =>
          json(202, { success: true, message: 'If the email exists…', data: null }),
        )
        const result = await authApi.forgotPassword({ email: 'a@x.test' })
        expectEqual(calls.length, 1, 'requests')
        expectEqual(calls[0].url, '/api/v1/auth/password/forgot', 'URL')
        expectEqual(calls[0].method, 'POST', 'method')
        expectEqual(calls[0].auth, null, 'Authorization')
        expectEqual(calls[0].body, JSON.stringify({ email: 'a@x.test' }), 'body')
        expectEqual(result ?? null, null, 'result')
      },
    )

    await check(
      'T18b',
      'resetPassword: POST /auth/password/reset {token, newPassword}, 204',
      async () => {
        reset()
        const { authApi } = await load(server)
        useFakeFetch(() => noContent())
        await authApi.resetPassword({ token: 'reset-abc', newPassword: 'newpass123' })
        expectEqual(calls.length, 1, 'requests')
        expectEqual(calls[0].url, '/api/v1/auth/password/reset', 'URL')
        expectEqual(calls[0].method, 'POST', 'method')
        expectEqual(calls[0].auth, null, 'Authorization')
        expectEqual(
          calls[0].body,
          JSON.stringify({ token: 'reset-abc', newPassword: 'newpass123' }),
          'body',
        )
      },
    )

    await check(
      'T18c',
      'reset 400 INVALID_INPUT {token} is an invalid link; other 400s are not',
      async () => {
        reset()
        const { authApi, authErrors } = await load(server)
        useFakeFetch(() =>
          json(400, {
            success: false,
            code: 'INVALID_INPUT',
            message: 'Invalid or expired reset token',
            data: { token: 'Invalid or expired reset token' },
          }),
        )
        const invalid = await caught(
          authApi.resetPassword({ token: 't', newPassword: 'newpass123' }),
        )
        expectEqual(authErrors.isInvalidTokenLink(invalid), true, 'token error')

        useFakeFetch(() =>
          json(400, {
            success: false,
            code: 'INVALID_INPUT',
            message: 'Validation failed',
            data: { newPassword: 'size must be between 8 and 72' },
          }),
        )
        const weak = await caught(authApi.resetPassword({ token: 't', newPassword: 'x' }))
        expectEqual(authErrors.isInvalidTokenLink(weak), false, 'password error')
        expectEqual(
          authErrors.fieldErrorsOf(weak).newPassword,
          'Mật khẩu cần 8 ký tự trở lên (tối đa 72 byte), có ít nhất 1 chữ in hoa, 1 chữ số và 1 ký tự đặc biệt.',
          'translated newPassword error',
        )

        useFakeFetch(() => json(500, { success: false, code: 'INTERNAL_ERROR', message: 'x' }))
        const server500 = await caught(
          authApi.resetPassword({ token: 't', newPassword: 'newpass123' }),
        )
        expectEqual(authErrors.isInvalidTokenLink(server500), false, '500')
        expectEqual(
          authErrors.isInvalidTokenLink(new TypeError('Failed to fetch')),
          false,
          'network',
        )
      },
    )

    await check('T20a', 'register: POST /auth/register, no token, 202 → void', async () => {
      reset()
      const { authApi } = await load(server)
      useFakeFetch(() =>
        json(202, { success: true, message: 'If the email can be used…', data: null }),
      )
      const body = {
        email: 'a@x.test',
        password: 'secret123',
        fullName: 'A',
        timezone: 'Asia/Ho_Chi_Minh',
      }
      const result = await authApi.register(body)
      expectEqual(calls.length, 1, 'requests')
      expectEqual(calls[0].url, '/api/v1/auth/register', 'URL')
      expectEqual(calls[0].method, 'POST', 'method')
      expectEqual(calls[0].auth, null, 'Authorization')
      expectEqual(calls[0].body, JSON.stringify(body), 'body')
      expectEqual(result ?? null, null, 'result')
    })

    await check(
      'T20b',
      'verifyEmail and resendVerification send exact requests without a token',
      async () => {
        reset()
        const { authApi } = await load(server)
        useFakeFetch(() => noContent())
        await authApi.verifyEmail({ token: 'verify-abc' })
        expectEqual(calls[0].url, '/api/v1/auth/email/verify', 'verify URL')
        expectEqual(calls[0].method, 'POST', 'verify method')
        expectEqual(calls[0].auth, null, 'verify Authorization')
        expectEqual(calls[0].body, JSON.stringify({ token: 'verify-abc' }), 'verify body')

        useFakeFetch(() => json(202, { success: true, message: 'If…', data: null }))
        const result = await authApi.resendVerification({ email: 'a@x.test' })
        expectEqual(calls[0].url, '/api/v1/auth/email/verification/resend', 'resend URL')
        expectEqual(calls[0].method, 'POST', 'resend method')
        expectEqual(calls[0].auth, null, 'resend Authorization')
        expectEqual(calls[0].body, JSON.stringify({ email: 'a@x.test' }), 'resend body')
        expectEqual(result ?? null, null, 'resend result')
      },
    )

    await check(
      'T20c',
      'verify 400 {token} is an invalid link; 403 / 429 get their own messages',
      async () => {
        reset()
        const { authApi, authErrors } = await load(server)
        useFakeFetch(() =>
          json(400, {
            success: false,
            code: 'INVALID_INPUT',
            message: 'Verification link is invalid or expired. Please request a new one',
            data: { token: 'invalid or expired' },
          }),
        )
        const invalid = await caught(authApi.verifyEmail({ token: 't' }))
        expectEqual(authErrors.isInvalidTokenLink(invalid), true, 'token error')
        expectEqual(authErrors.isEmailNotVerified(invalid), false, '400 is not unverified')

        useFakeFetch(() =>
          json(403, {
            success: false,
            code: 'EMAIL_NOT_VERIFIED',
            message: 'Please confirm…',
            data: null,
          }),
        )
        const unverified = await caught(authApi.login({ email: 'a@x.test', password: 'secret123' }))
        expectEqual(authErrors.isEmailNotVerified(unverified), true, '403 EMAIL_NOT_VERIFIED')
        expectEqual(
          authErrors.formErrorOf(unverified),
          'Email của bạn chưa được xác nhận. Hãy mở liên kết trong email xác nhận, hoặc gửi lại email.',
          '403 message',
        )

        useFakeFetch(() =>
          json(403, { success: false, code: 'FORBIDDEN', message: 'x', data: null }),
        )
        const forbidden = await caught(authApi.login({ email: 'a@x.test', password: 'secret123' }))
        expectEqual(authErrors.isEmailNotVerified(forbidden), false, 'other 403')

        useFakeFetch(() =>
          json(429, { success: false, code: 'TOO_MANY_REQUESTS', message: 'Too many', data: null }),
        )
        const limited = await caught(authApi.resendVerification({ email: 'a@x.test' }))
        expectEqual(
          authErrors.formErrorOf(limited),
          'Bạn đã thử quá nhiều lần. Vui lòng đợi một lúc rồi thử lại.',
          '429 message',
        )
        expectEqual(
          authErrors.isEmailNotVerified(new TypeError('Failed to fetch')),
          false,
          'network',
        )
      },
    )

    await check('T20d', 'tokenFromHash reads only #token= from the fragment', async () => {
      reset()
      const { verifyLink } = await load(server)
      const cases = [
        ['#token=abc_DEF-123', 'abc_DEF-123'],
        ['token=abc', 'abc'],
        ['#token=%20abc%20', 'abc'],
        ['#other=1&token=xyz', 'xyz'],
        ['#token=', ''],
        ['#tok=abc', ''],
        ['', ''],
      ]
      for (const [input, expected] of cases) {
        expectEqual(
          verifyLink.tokenFromHash(input),
          expected,
          `tokenFromHash(${JSON.stringify(input)})`,
        )
      }
    })

    // ---------- T21: accepted assignments, assignee task status (FE-3, AS-03) ----------

    const isAcceptedList = (req) =>
      req.method === 'GET' && req.url === '/api/v1/assignments?status=ACCEPTED'
    const isTaskStatus = (req, id) =>
      req.method === 'PATCH' && req.url === `/api/v1/assignments/${id}/task-status`
    const acceptedItem = (id, taskStatus = 'TODO', taskVersion = 0) => ({
      id,
      assigneeUserId: 1,
      assignmentStatus: 'ACCEPTED',
      task: { taskId: id + 100, title: `A${id}`, priority: 'HIGH', taskStatus, taskVersion },
    })
    const changed = (id, taskStatus, taskVersion) =>
      json(200, { success: true, data: acceptedItem(id, taskStatus, taskVersion) })
    const acceptedServerError = () =>
      json(500, { success: false, code: 'INTERNAL_ERROR', message: 'x' })
    const patchCount = () => calls.filter((c) => c.method === 'PATCH').length
    const acceptedGets = () => calls.filter(isAcceptedList).length
    const acceptedSnap = (m) => m.accepted.getAcceptedSnapshot()
    const acceptedIds = (m) =>
      acceptedSnap(m)
        .items.map((i) => i.id)
        .join()
    const taskOf = (m, id) => acceptedSnap(m).items.find((i) => i.id === id)?.task
    /** Opens "Đã nhận" as fake-a; `custom` may answer before the default list [5 TODO v0, 6 IN_PROGRESS v3]. */
    async function openAcceptedAs(custom = () => undefined) {
      reset({ [KEY]: 'fake-a' })
      const modules = await load(server)
      useFakeFetch(
        (req) =>
          custom(req) ??
          (isAcceptedList(req)
            ? listBody(acceptedItem(5), acceptedItem(6, 'IN_PROGRESS', 3))
            : acceptedServerError()),
      )
      modules.accepted.openAccepted()
      await settleMany()
      return modules
    }

    await check(
      'T21a',
      'accepted: exact GET; PATCH by assignment id with taskVersion',
      async () => {
        const m = await openAcceptedAs((req) =>
          isTaskStatus(req, 6) ? changed(6, 'COMPLETED', 4) : undefined,
        )
        try {
          expectEqual(calls[0].url, '/api/v1/assignments?status=ACCEPTED', 'GET URL (no groupId)')
          expectEqual(calls[0].auth, 'Bearer fake-a', 'GET Authorization')
          expectEqual(acceptedIds(m), '5,6', 'items')
          const result = await m.accepted.changeTaskStatus(6, 'COMPLETED')
          expectEqual(result.status, 'ok', 'result')
          const patch = calls.find((c) => c.method === 'PATCH')
          expectEqual(patch.url, '/api/v1/assignments/6/task-status', 'URL (id 6, not taskId 106)')
          expectEqual(patch.body, JSON.stringify({ status: 'COMPLETED', version: 3 }), 'body')
          expectEqual(patch.auth, 'Bearer fake-a', 'PATCH Authorization')
          expectEqual(taskOf(m, 6).taskStatus, 'COMPLETED', 'new status shown')
          expectEqual(taskOf(m, 6).taskVersion, 4, 'new version kept')
          expectEqual(acceptedGets(), 1, 'no reload after a confirmed change')
        } finally {
          m.accepted.closeAccepted()
        }
      },
    )

    await check(
      'T21b',
      'accepted: an item is busy during its PATCH and never sent twice',
      async () => {
        const gate = deferred()
        const m = await openAcceptedAs((req) => (isTaskStatus(req, 5) ? gate.promise : undefined))
        try {
          const pending = m.accepted.changeTaskStatus(5, 'IN_PROGRESS')
          expectEqual(acceptedSnap(m).busyIds.join(), '5', 'busyIds during the PATCH')
          // Not awaited before the count: a second PATCH would wait on the same gate and hang the check.
          const second = m.accepted.changeTaskStatus(5, 'COMPLETED')
          await settleMany()
          expectEqual(patchCount(), 1, 'PATCHes while busy')
          gate.release(changed(5, 'IN_PROGRESS', 1))
          expectEqual((await second).status, 'ignored', 'second change while busy')
          expectEqual((await pending).status, 'ok', 'result')
          expectEqual(acceptedSnap(m).busyIds.length, 0, 'busyIds after')
        } finally {
          m.accepted.closeAccepted()
        }
      },
    )

    await check(
      'T21c',
      'accepted: the next PATCH sends the version of the last response',
      async () => {
        let patches = 0
        const m = await openAcceptedAs((req) => {
          if (!isTaskStatus(req, 5)) return undefined
          patches += 1
          return patches === 1 ? changed(5, 'IN_PROGRESS', 1) : changed(5, 'COMPLETED', 2)
        })
        try {
          expectEqual((await m.accepted.changeTaskStatus(5, 'IN_PROGRESS')).status, 'ok', 'first')
          expectEqual((await m.accepted.changeTaskStatus(5, 'COMPLETED')).status, 'ok', 'second')
          const bodies = calls.filter((c) => c.method === 'PATCH').map((c) => c.body)
          expectEqual(
            bodies[0],
            JSON.stringify({ status: 'IN_PROGRESS', version: 0 }),
            'first body',
          )
          expectEqual(bodies[1], JSON.stringify({ status: 'COMPLETED', version: 1 }), 'second body')
          expectEqual(
            (await m.accepted.changeTaskStatus(5, 'COMPLETED')).status,
            'ignored',
            'same status again',
          )
          expectEqual(patchCount(), 2, 'PATCHes')
        } finally {
          m.accepted.closeAccepted()
        }
      },
    )

    await check(
      'T21d',
      'accepted: 409 STALE_VERSION reloads by GET and shows the fresh version',
      async () => {
        let gets = 0
        const m = await openAcceptedAs((req) => {
          if (isTaskStatus(req, 5)) return conflict('STALE_VERSION')
          if (isAcceptedList(req)) {
            gets += 1
            return gets === 1
              ? listBody(acceptedItem(5), acceptedItem(6, 'IN_PROGRESS', 3))
              : listBody(acceptedItem(5, 'IN_PROGRESS', 1), acceptedItem(6, 'IN_PROGRESS', 3))
          }
        })
        try {
          const result = await m.accepted.changeTaskStatus(5, 'COMPLETED')
          expectEqual(result.status, 'recovered', 'status')
          expectEqual(result.outcome, 'present', 'outcome')
          expectEqual(result.error?.code, 'STALE_VERSION', 'error code kept for the message')
          expectEqual(taskOf(m, 5).taskStatus, 'IN_PROGRESS', 'fresh status')
          expectEqual(taskOf(m, 5).taskVersion, 1, 'fresh version')
          expectEqual(acceptedSnap(m).lockedIds.length, 0, 'unlocked after the reload')
          expectEqual(patchCount(), 1, 'PATCHes (never replayed)')
          expectEqual(acceptedGets(), 2, 'GETs')
        } finally {
          m.accepted.closeAccepted()
        }
      },
    )

    await check(
      'T21e',
      'accepted: 409 DATA_CONFLICT / 403 / 404 / 5xx / network reload by GET only',
      async () => {
        const failures = [
          ['409', () => conflict('DATA_CONFLICT')],
          ['403', () => forbidden()],
          ['404', () => json(404, { success: false, code: 'RESOURCE_NOT_FOUND', message: 'x' })],
          ['500', () => acceptedServerError()],
          ['network', () => Promise.reject(new TypeError('Failed to fetch'))],
        ]
        for (const [name, failure] of failures) {
          let gets = 0
          const m = await openAcceptedAs((req) => {
            if (isTaskStatus(req, 5)) return failure()
            if (isAcceptedList(req)) {
              gets += 1
              return gets === 1
                ? listBody(acceptedItem(5), acceptedItem(6, 'IN_PROGRESS', 3))
                : listBody(acceptedItem(6, 'IN_PROGRESS', 3))
            }
          })
          try {
            const result = await m.accepted.changeTaskStatus(5, 'IN_PROGRESS')
            expectEqual(result.status, 'recovered', `${name}: status`)
            expectEqual(result.outcome, 'gone', `${name}: outcome`)
            expectEqual(acceptedIds(m), '6', `${name}: items after the reload`)
            expectEqual(patchCount(), 1, `${name}: PATCHes (never replayed)`)
            expectEqual(acceptedGets(), 2, `${name}: GETs`)
          } finally {
            m.accepted.closeAccepted()
          }
        }
        // A failed reload keeps the item locked until a GET succeeds.
        let mode = 'ok'
        const m = await openAcceptedAs((req) => {
          if (isTaskStatus(req, 5)) return conflict('DATA_CONFLICT')
          if (isAcceptedList(req) && mode === 'fail') return acceptedServerError()
        })
        try {
          mode = 'fail'
          const result = await m.accepted.changeTaskStatus(5, 'IN_PROGRESS')
          expectEqual(result.outcome, 'unknown', 'outcome when the reload fails')
          expectEqual(acceptedSnap(m).lockedIds.join(), '5', 'locked')
          expectEqual(
            (await m.accepted.changeTaskStatus(5, 'COMPLETED')).status,
            'ignored',
            'change while locked',
          )
          mode = 'ok'
          expectEqual(await m.accepted.refreshAccepted(), 'ok', 'retry GET')
          expectEqual(acceptedSnap(m).lockedIds.length, 0, 'unlocked')
          expectEqual(patchCount(), 1, 'PATCHes')
        } finally {
          m.accepted.closeAccepted()
        }
      },
    )

    await check(
      'T21f',
      'accepted: a GET or PATCH sent before an account switch is dropped',
      async () => {
        const slowGet = deferred()
        let first = true
        const m = await openAcceptedAs((req) => {
          if (isAcceptedList(req) && req.auth === 'Bearer fake-a' && first) {
            first = false
            return slowGet.promise
          }
          if (isAcceptedList(req) && req.auth === 'Bearer fake-b') return listBody(acceptedItem(7))
        })
        try {
          m.auth.setToken('fake-b')
          await settleMany()
          expectEqual(acceptedIds(m), '7', "account b's list")
          slowGet.release(listBody(acceptedItem(99)))
          await settleMany()
          expectEqual(acceptedIds(m), '7', 'late list of account a ignored')

          const slowPatch = deferred()
          useFakeFetch((req) => {
            if (isTaskStatus(req, 7)) return slowPatch.promise
            if (isAcceptedList(req) && req.auth === 'Bearer fake-c')
              return listBody(acceptedItem(8))
            return listBody(acceptedItem(7))
          })
          const pending = m.accepted.changeTaskStatus(7, 'IN_PROGRESS')
          m.auth.setToken('fake-c')
          await settleMany()
          slowPatch.release(changed(7, 'IN_PROGRESS', 1))
          expectEqual((await pending).status, 'stale', 'PATCH result after the switch')
          expectEqual(acceptedIds(m), '8', "account c's list")
        } finally {
          m.accepted.closeAccepted()
        }
      },
    )

    await check('T21g', 'accepted: leaving the section drops GET and PATCH results', async () => {
      const slowPatch = deferred()
      const m = await openAcceptedAs((req) =>
        isTaskStatus(req, 5) ? slowPatch.promise : undefined,
      )
      const pending = m.accepted.changeTaskStatus(5, 'IN_PROGRESS')
      m.accepted.closeAccepted()
      slowPatch.release(changed(5, 'IN_PROGRESS', 1))
      expectEqual((await pending).status, 'stale', 'PATCH result after close')
      expectEqual(acceptedSnap(m).status, 'idle', 'state cleared')
      expectEqual(acceptedSnap(m).items.length, 0, 'no items')
      expectEqual(await m.accepted.refreshAccepted(), 'stale', 'refresh while closed')
    })

    await check(
      'T21h',
      'accepted: only TODO/IN_PROGRESS/COMPLETED; nothing sent without a version or for a CANCELLED task',
      async () => {
        const m = await openAcceptedAs((req) => {
          if (isAcceptedList(req)) {
            const noVersion = acceptedItem(9)
            delete noVersion.task.taskVersion
            return listBody(acceptedItem(5), acceptedItem(8, 'CANCELLED', 2), noVersion)
          }
        })
        try {
          expectEqual(
            m.assignmentsApi.ASSIGNEE_TASK_STATUSES.join(),
            'TODO,IN_PROGRESS,COMPLETED',
            'offered statuses',
          )
          expectEqual(
            (await m.accepted.changeTaskStatus(5, 'CANCELLED')).status,
            'invalid',
            'CANCELLED',
          )
          expectEqual(
            (await m.accepted.changeTaskStatus(8, 'TODO')).status,
            'invalid',
            'task CANCELLED',
          )
          expectEqual(
            (await m.accepted.changeTaskStatus(9, 'IN_PROGRESS')).status,
            'invalid',
            'no taskVersion',
          )
          expectEqual(
            (await m.accepted.changeTaskStatus(42, 'IN_PROGRESS')).status,
            'ignored',
            'unknown item',
          )
          const items = acceptedSnap(m).items
          expectEqual(m.accepted.canChangeTaskStatus(items[0]), true, 'item 5 changeable')
          expectEqual(m.accepted.canChangeTaskStatus(items[1]), false, 'item 8 not changeable')
          expectEqual(m.accepted.canChangeTaskStatus(items[2]), false, 'item 9 not changeable')
          expectEqual(patchCount(), 0, 'PATCHes')
        } finally {
          m.accepted.closeAccepted()
        }
      },
    )

    await check(
      'T21i',
      'accepted: 400 or an unreadable 2xx never changes the item silently',
      async () => {
        const m = await openAcceptedAs((req) =>
          isTaskStatus(req, 5)
            ? json(400, { success: false, code: 'INVALID_INPUT', message: 'x' })
            : undefined,
        )
        try {
          const result = await m.accepted.changeTaskStatus(5, 'IN_PROGRESS')
          expectEqual(result.status, 'error', 'status')
          expectEqual(taskOf(m, 5).taskStatus, 'TODO', 'item unchanged (the select snaps back)')
          expectEqual(acceptedSnap(m).busyIds.length, 0, 'not busy')
          expectEqual(acceptedSnap(m).lockedIds.length, 0, 'not locked')
          expectEqual(acceptedGets(), 1, 'no reload for a definite rejection')
        } finally {
          m.accepted.closeAccepted()
        }
        // A 2xx that is not the expected ACCEPTED assignment is an unknown outcome: reload, never success.
        const m2 = await openAcceptedAs((req) =>
          isTaskStatus(req, 5) ? json(200, { success: true, data: { id: 5 } }) : undefined,
        )
        try {
          const result = await m2.accepted.changeTaskStatus(5, 'IN_PROGRESS')
          expectEqual(result.status, 'recovered', 'unreadable 2xx')
          expectEqual(acceptedGets(), 2, 'reloaded by GET')
          expectEqual(patchCount(), 1, 'PATCHes')
        } finally {
          m2.accepted.closeAccepted()
        }
      },
    )

    // ---------- T22: group BUSY/FREE grid (flow 6) ----------

    const availabilityBody = (members) => json(200, { success: true, data: { members } })
    const isAvailabilityGet = (req) =>
      req.method === 'GET' && req.url.startsWith('/api/v1/groups/7/availability?')
    const windowOf = (req) => {
      const params = new URL(req.url, 'http://x').searchParams
      return { start: params.get('start'), end: params.get('end') }
    }
    const busyOf = (snapshot) =>
      JSON.stringify(snapshot.members.map((m) => `${m.userId}:${(m.busy ?? []).length}`))

    await check(
      'T22a',
      'availability: week, labels and day segments in the account zone, whatever the browser zone',
      async () => {
        const previousTz = process.env.TZ
        // The browser is in UTC; the account zone (Asia/Ho_Chi_Minh, +07) must decide days and times.
        process.env.TZ = 'UTC'
        try {
          reset()
          const { availability } = await load(server)
          const zone = 'Asia/Ho_Chi_Minh'
          // Sunday 06/12 15:30 in +07 (08:30Z).
          const sunday = Date.parse('2026-12-06T08:30:00Z')
          const monday = availability.startOfWeek(sunday, zone)
          expectEqual(monday, '2026-11-30', 'Sunday → Monday of the week')
          // Monday 30/11 00:30 in +07 is still Sunday 29/11 in UTC: the account zone wins.
          expectEqual(
            availability.startOfWeek(Date.parse('2026-11-29T17:30:00Z'), zone),
            '2026-11-30',
            'Monday 00:30 +07 (browser still on Sunday)',
          )
          expectEqual(availability.weekLabel(monday), '30/11 – 06/12/2026', 'week label')
          expectEqual(availability.dayLabel(monday), 'T2 30/11', 'day label')
          expectEqual(availability.dayName('2026-12-06'), 'Chủ nhật 06/12/2026', 'day name')
          const win = availability.weekWindow(monday, zone)
          expectEqual(win.start, '2026-11-29T17:00:00.000Z', 'window start = Monday 00:00 +07')
          expectEqual(win.end, '2026-12-06T17:00:00.000Z', 'window end = next Monday 00:00 +07')
          expectEqual(availability.resolveTimeZone('Not/AZone'), zone, 'invalid zone → default')

          const d1 = availability.dayStartMs('2026-12-01', zone)
          const d2 = availability.dayStartMs('2026-12-02', zone)
          const d3 = availability.dayStartMs('2026-12-03', zone)
          const busy = [
            // 01/12 22:00 → 02/12 01:30 (+07)
            { startAt: '2026-12-01T15:00:00Z', endAt: '2026-12-01T18:30:00Z' },
            { startAt: 'not a date', endAt: '2026-12-01T02:00:00Z' },
            { startAt: '2026-12-01T02:00:00Z', endAt: '2026-12-01T02:00:00Z' },
            // 01/12 06:00 → 12:00 (+07)
            { startAt: '2026-11-30T23:00:00Z', endAt: '2026-12-01T05:00:00Z' },
          ]
          const day1 = availability.daySegments(busy, d1, d2)
          expectEqual(day1.length, 2, 'day 1 segments (invalid and empty skipped)')
          expectEqual(day1[0].left, 25, 'sorted: 06:00 starts at 25%')
          expectEqual(day1[0].width, 25, '06:00–12:00 width')
          expectEqual(
            availability.describeDay(day1, d2, zone),
            'Bận 06:00–12:00, 22:00–24:00',
            'day 1 text in +07',
          )
          const day2 = availability.daySegments(busy, d2, d3)
          expectEqual(availability.describeDay(day2, d3, zone), 'Bận 00:00–01:30', 'day 2 text')
          expectEqual(
            availability.describeDay(availability.daySegments([], d2, d3), d3, zone),
            'Rảnh',
            'free day',
          )
          expectEqual(availability.daySegments(undefined, d2, d3).length, 0, 'no busy list')
        } finally {
          if (previousTz === undefined) delete process.env.TZ
          else process.env.TZ = previousTz
        }
      },
    )

    await check(
      'T22b',
      'availability: a DST week of the account zone keeps its real length (Europe/Berlin)',
      async () => {
        reset()
        const { availability } = await load(server)
        const zone = 'Europe/Berlin'
        // Sunday 25/10/2026 12:00 in Berlin: DST ends that night (25 h day).
        const monday = availability.startOfWeek(Date.parse('2026-10-25T11:00:00Z'), zone)
        expectEqual(monday, '2026-10-19', 'Monday of the DST week')
        const win = availability.weekWindow(monday, zone)
        expectEqual(
          (Date.parse(win.end) - Date.parse(win.start)) / 3_600_000,
          169,
          'hours in the week (25 h Sunday)',
        )
        const bounds = availability.weekBoundaries(monday, zone)
        expectEqual((bounds[7] - bounds[6]) / 3_600_000, 25, 'Sunday length')
        expectEqual(availability.timeOf(bounds[7], zone), '00:00', 'next Monday starts at 00:00')
        expectEqual(availability.timeOf(bounds[6], zone), '00:00', 'Sunday starts at 00:00')
      },
    )

    await check(
      'T22c',
      'availability: opening sends one exact GET for the week and shows only ids and intervals',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { availabilityStore, availability } = await load(server)
        useFakeFetch((req) =>
          isAvailabilityGet(req)
            ? availabilityBody([
                {
                  userId: 1,
                  busy: [{ startAt: '2026-12-01T08:00:00Z', endAt: '2026-12-01T09:00:00Z' }],
                },
                { userId: 2, busy: [] },
              ])
            : json(500, { success: false }),
        )
        try {
          const now = new Date(2026, 11, 3, 10)
          availabilityStore.openAvailability(7, now)
          expectEqual(
            availabilityStore.getAvailabilitySnapshot().status,
            'loading',
            'status at open',
          )
          await settle()
          expectEqual(calls.length, 1, 'GET count')
          expectEqual(calls[0].auth, 'Bearer fake-a', 'Authorization')
          const expected = availability.weekWindow(availability.startOfWeek(now))
          const sent = windowOf(calls[0])
          expectEqual(sent.start, expected.start, 'start')
          expectEqual(sent.end, expected.end, 'end')
          const snap = availabilityStore.getAvailabilitySnapshot()
          expectEqual(snap.status, 'ready', 'status')
          expectEqual(busyOf(snap), JSON.stringify(['1:1', '2:0']), 'members')
        } finally {
          availabilityStore.closeAvailability()
        }
      },
    )

    await check(
      'T22d',
      'availability: changing the week clears the grid at once; a late GET of the old week is dropped',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { availabilityStore, availability } = await load(server)
        const second = deferred()
        let count = 0
        useFakeFetch(() => {
          count += 1
          if (count === 1) return availabilityBody([{ userId: 1, busy: [] }])
          if (count === 2) return second.promise
          return availabilityBody([{ userId: 2, busy: [] }])
        })
        try {
          const now = new Date(2026, 11, 3, 10)
          availabilityStore.openAvailability(7, now)
          await settle()
          expectEqual(
            busyOf(availabilityStore.getAvailabilitySnapshot()),
            JSON.stringify(['1:0']),
            'week 1',
          )
          availabilityStore.moveWeek(1)
          const moved = availabilityStore.getAvailabilitySnapshot()
          expectEqual(moved.status, 'loading', 'status after move')
          expectEqual(moved.members.length, 0, 'grid cleared at once')
          const week = (n) => availability.addDays(availability.startOfWeek(now), 7 * n)
          expectEqual(moved.weekStart, week(1), 'week moved')
          availabilityStore.moveWeek(1)
          await settle()
          expectEqual(
            windowOf(calls[1]).start,
            availability.weekWindow(week(1)).start,
            'second GET start',
          )
          expectEqual(
            windowOf(calls[2]).start,
            availability.weekWindow(week(2)).start,
            'third GET start',
          )
          second.release(availabilityBody([{ userId: 9, busy: [] }]))
          await settle()
          const snap = availabilityStore.getAvailabilitySnapshot()
          expectEqual(busyOf(snap), JSON.stringify(['2:0']), 'rows of the newest week')
          expectEqual(snap.weekStart, week(2), 'week kept')
          availabilityStore.showWeekOf(now)
          expectEqual(
            availabilityStore.getAvailabilitySnapshot().weekStart,
            availability.startOfWeek(now),
            '"Tuần này"',
          )
        } finally {
          availabilityStore.closeAvailability()
        }
      },
    )

    await check(
      'T22e',
      'availability: a token change or closing the panel drops results of the old context',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { availabilityStore, auth } = await load(server)
        const getA = deferred()
        useFakeFetch((req) =>
          req.auth === 'Bearer fake-a' ? getA.promise : availabilityBody([{ userId: 8, busy: [] }]),
        )
        try {
          availabilityStore.openAvailability(7, new Date(2026, 11, 3))
          auth.setToken('fake-b')
          expectEqual(availabilityStore.getAvailabilitySnapshot().members.length, 0, 'cleared')
          await settle()
          getA.release(availabilityBody([{ userId: 1, busy: [] }]))
          await settle()
          expectEqual(
            busyOf(availabilityStore.getAvailabilitySnapshot()),
            JSON.stringify(['8:0']),
            'rows of B',
          )

          const late = deferred()
          useFakeFetch(() => late.promise)
          availabilityStore.reloadAvailability()
          availabilityStore.closeAvailability()
          late.release(availabilityBody([{ userId: 9, busy: [] }]))
          await settle()
          const closed = availabilityStore.getAvailabilitySnapshot()
          expectEqual(closed.status, 'idle', 'closed status')
          expectEqual(closed.members.length, 0, 'closed members')
        } finally {
          availabilityStore.closeAvailability()
        }
      },
    )

    await check(
      'T22f',
      'availability: 403 clears the grid; 400 INVALID_TIME_RANGE and other errors are reported',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { availabilityStore } = await load(server)
        let answer = () => availabilityBody([{ userId: 1, busy: [] }])
        useFakeFetch(() => answer())
        try {
          availabilityStore.openAvailability(7, new Date(2026, 11, 3))
          await settle()
          answer = () => json(500, { success: false, code: 'INTERNAL_ERROR', message: 'x' })
          availabilityStore.reloadAvailability()
          await settle()
          let snap = availabilityStore.getAvailabilitySnapshot()
          expectEqual(snap.errorCode, 'OTHER', '500 code')
          expectEqual(snap.members.length, 1, '500 keeps the last data')
          answer = () =>
            json(400, { success: false, code: 'INVALID_TIME_RANGE', message: 'x', data: null })
          availabilityStore.reloadAvailability()
          await settle()
          expectEqual(
            availabilityStore.getAvailabilitySnapshot().errorCode,
            'INVALID_TIME_RANGE',
            '400',
          )
          answer = () => json(200, { success: true, data: { members: [{ userId: 1, busy: [] }] } })
          availabilityStore.reloadAvailability()
          await settle()
          answer = forbidden
          availabilityStore.reloadAvailability()
          await settle()
          snap = availabilityStore.getAvailabilitySnapshot()
          expectEqual(snap.status, 'error', '403 status')
          expectEqual(snap.errorCode, 'FORBIDDEN', '403 code')
          expectEqual(snap.members.length, 0, '403 clears the grid')
          answer = () => json(200, { success: true, data: { unexpected: true } })
          availabilityStore.reloadAvailability()
          await settle()
          expectEqual(availabilityStore.getAvailabilitySnapshot().status, 'error', 'unreadable 200')
        } finally {
          availabilityStore.closeAvailability()
        }
      },
    )

    await check(
      'T22g',
      'availability: the GET window follows the account zone passed on open, not the browser zone',
      async () => {
        const previousTz = process.env.TZ
        process.env.TZ = 'UTC'
        reset({ [KEY]: 'fake-a' })
        const { availabilityStore } = await load(server)
        useFakeFetch((req) =>
          isAvailabilityGet(req) ? availabilityBody([]) : json(500, { success: false }),
        )
        try {
          // Thursday 03/12/2026 10:00Z; account in Asia/Tokyo (+09): week of Monday 30/11 00:00 +09.
          availabilityStore.openAvailability(7, new Date('2026-12-03T10:00:00Z'), 'Asia/Tokyo')
          await settle()
          const sent = windowOf(calls[0])
          expectEqual(sent.start, '2026-11-29T15:00:00.000Z', 'start = Monday 00:00 +09')
          expectEqual(sent.end, '2026-12-06T15:00:00.000Z', 'end = next Monday 00:00 +09')
          const snap = availabilityStore.getAvailabilitySnapshot()
          expectEqual(snap.timeZone, 'Asia/Tokyo', 'zone kept in the state')
          expectEqual(snap.weekStart, '2026-11-30', 'week start')
          availabilityStore.closeAvailability()
          availabilityStore.openAvailability(7, new Date('2026-12-03T10:00:00Z'), 'Not/AZone')
          await settle()
          expectEqual(
            availabilityStore.getAvailabilitySnapshot().timeZone,
            'Asia/Ho_Chi_Minh',
            'invalid zone → default',
          )
        } finally {
          availabilityStore.closeAvailability()
          if (previousTz === undefined) delete process.env.TZ
          else process.env.TZ = previousTz
        }
      },
    )

    // ---------- T23: tasks page fixes after review #87 ----------

    await check(
      'T23a',
      'tasks: deadlines are read and shown in the account zone, whatever the browser zone',
      async () => {
        const previousTz = process.env.TZ
        process.env.TZ = 'UTC'
        try {
          reset()
          const { taskTime } = await load(server)
          const zone = 'Asia/Ho_Chi_Minh'
          expectEqual(
            taskTime.deadlineToInput('2026-12-03T11:00:00Z', zone),
            '2026-12-03T18:00',
            'ISO → input in +07 (browser in UTC)',
          )
          expectEqual(
            taskTime.deadlineFromInput(' 2026-12-03T18:00 ', zone),
            '2026-12-03T11:00:00.000Z',
            'input in +07 → ISO',
          )
          const shown = taskTime.formatTaskDateTime('2026-12-03T17:30:00Z', zone)
          expectEqual(
            shown.includes('04/12/2026') && shown.includes('00:30'),
            true,
            `shown ${shown}`,
          )
          expectEqual(taskTime.deadlineToInput(null, zone), '', 'no deadline → empty input')
          expectEqual(taskTime.deadlineFromInput('   ', zone), null, 'empty input → null')
          expectEqual(
            taskTime.deadlineFromInput('03/12/2026 18:00', zone),
            null,
            'malformed → null',
          )
          expectEqual(taskTime.formatTaskDateTime(null, zone), 'Không có hạn chót', 'empty text')
          expectEqual(taskTime.formatTaskDateTime('x', zone), 'x', 'unreadable kept as is')
          expectEqual(taskTime.resolveTaskTimeZone('Not/AZone'), zone, 'invalid zone → default')
          expectEqual(
            taskTime.deadlineFromInput('2026-12-03T18:00', 'Not/AZone'),
            '2026-12-03T11:00:00.000Z',
            'invalid zone uses the default',
          )
        } finally {
          if (previousTz === undefined) delete process.env.TZ
          else process.env.TZ = previousTz
        }
      },
    )

    await check(
      'T23b',
      'tasks: a wall-clock time skipped by DST in the account zone is rejected',
      async () => {
        reset()
        const { taskTime } = await load(server)
        expectEqual(
          taskTime.deadlineFromInput('2026-03-29T02:30', 'Europe/Berlin'),
          null,
          '02:30 does not exist on 29/03/2026 in Berlin',
        )
        expectEqual(
          taskTime.deadlineFromInput('2026-03-29T03:30', 'Europe/Berlin'),
          '2026-03-29T01:30:00.000Z',
          '03:30 CEST',
        )
      },
    )

    await check(
      'T23c',
      'tasks: the token subscription ignores other storage keys (theme) and reacts to the token key',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const previousAdd = globalThis.addEventListener
        const handlers = []
        globalThis.addEventListener = (type, handler) => {
          if (type === 'storage') handlers.push(handler)
        }
        try {
          const { auth } = await load(server)
          let calls = 0
          const unsubscribe = auth.subscribeToken(() => {
            calls += 1
          })
          try {
            expectEqual(handlers.length, 1, 'one storage handler registered')
            handlers[0]({ key: 'planwise.theme' })
            expectEqual(calls, 0, 'theme change in another tab: no reset')
            handlers[0]({ key: KEY })
            expectEqual(calls, 1, 'token change in another tab: reset')
            handlers[0]({ key: null })
            expectEqual(calls, 2, 'storage cleared: reset')
          } finally {
            unsubscribe()
          }
        } finally {
          globalThis.addEventListener = previousAdd
        }
      },
    )

    // ---------- T24: password and email rules (same as CredentialRules.java) ----------
    await check(
      'T24a',
      'passwordProblem: length, uppercase, digit and special character',
      async () => {
        const { authErrors } = await load(server)
        const p = authErrors.passwordProblem
        expectEqual(p('Abc@123'), 'Mật khẩu cần ít nhất 8 ký tự.', '7 chars')
        expectEqual(p('Abcd@123'), null, 'valid 8 chars')
        expectEqual(p('Đăngnhập@1'), null, 'Vietnamese uppercase counts')
        expectEqual(p('abcd@1234'), 'Mật khẩu cần ít nhất 1 chữ in hoa.', 'no uppercase')
        expectEqual(p('Abcd@efgh'), 'Mật khẩu cần ít nhất 1 chữ số.', 'no digit')
        expectEqual(
          p('Abcd12345'),
          'Mật khẩu cần ít nhất 1 ký tự đặc biệt (ví dụ @ # ! $ %).',
          'no special character',
        )
        expectEqual(
          p('Abcd 1234'),
          'Mật khẩu cần ít nhất 1 ký tự đặc biệt (ví dụ @ # ! $ %).',
          'a space is not special',
        )
        expectEqual(
          p('A1@' + 'ă'.repeat(35)),
          'Mật khẩu quá dài (tối đa 72 byte; chữ có dấu chiếm nhiều byte hơn).',
          '73 bytes',
        )
      },
    )

    await check('T24b', 'emailProblem: shape and length', async () => {
      const { authErrors } = await load(server)
      const e = authErrors.emailProblem
      expectEqual(e(''), 'Vui lòng nhập email.', 'empty')
      expectEqual(e('ten@email.com'), null, 'valid')
      expectEqual(e('a.b+c@sub.example.vn'), null, 'subdomain and plus')
      for (const bad of [
        'ten',
        'ten@',
        '@email.com',
        'ten@email',
        'ten@email.c',
        'te n@email.com',
        'a@b@c.com',
      ]) {
        expectEqual(e(bad), 'Email không hợp lệ.', bad)
      }
      expectEqual(e('a'.repeat(246) + '@email.com'), 'Email không hợp lệ.', '256 chars')
    })

    await check(
      'T24c',
      'confirmPasswordProblem: register "Nhập lại mật khẩu" (BUG-14)',
      async () => {
        const { authErrors } = await load(server)
        const c = authErrors.confirmPasswordProblem
        expectEqual(c('Abcd@123', ''), 'Vui lòng nhập lại mật khẩu.', 'empty')
        expectEqual(c('Abcd@123', 'Abcd@124'), 'Mật khẩu nhập lại không khớp.', 'different')
        expectEqual(c('Abcd@123', 'abcd@123'), 'Mật khẩu nhập lại không khớp.', 'case differs')
        expectEqual(c('Abcd@123', 'Abcd@123 '), 'Mật khẩu nhập lại không khớp.', 'never trimmed')
        expectEqual(c('Abcd@123', 'Abcd@123'), null, 'same')
      },
    )

    // ---------- T25: personal schedule (FIX-04): fixed events, account zone, DST, form fields, zone guard ----------

    const NY = 'America/New_York'
    const SCL = 'America/Santiago'
    const HCM = 'Asia/Ho_Chi_Minh'
    const fixedEvent = (id, title, recurrenceType, startAt, endAt) => ({
      fixedEventId: id,
      title,
      recurrenceType,
      startAt,
      endAt,
    })
    const committedSession = (id, title, startAt, endAt) => ({
      sessionId: id,
      taskId: id,
      taskTitle: title,
      startAt,
      endAt,
      status: 'CONFIRMED',
    })
    const proposedSession = (id, title, startAt, endAt) => ({
      sessionId: id,
      taskId: id,
      taskTitle: title,
      startAt,
      endAt,
      status: 'PROPOSED',
      version: 3,
    })
    const layoutsOf = (ct, events, sessions, days, zone) =>
      ct.buildDayLayouts(ct.buildItems(events, sessions), days, zone)
    const layoutOf = (layouts, day) => layouts.find((layout) => layout.day === day)

    await check(
      'T25a',
      'schedule: query window and days follow the account zone (browser zone UTC and Los Angeles), also on DST weeks',
      async () => {
        const previousTz = process.env.TZ
        try {
          for (const browserZone of ['UTC', 'America/Los_Angeles']) {
            process.env.TZ = browserZone
            reset()
            const { calendarTime: ct } = await load(server)
            // Thursday 03/12/2026; account in Asia/Tokyo (+09): week Monday 30/11 00:00 +09.
            const week = ct.visibleDays('2026-12-03', 'week')
            expectEqual(
              week.join(','),
              '2026-11-30,2026-12-01,2026-12-02,2026-12-03,2026-12-04,2026-12-05,2026-12-06',
              'week days',
            )
            expectEqual(
              ct.visibleDays('2026-12-06', 'week')[0],
              '2026-11-30',
              'Sunday belongs to the week before',
            )
            expectEqual(ct.visibleDays('2026-12-03', 'day').join(','), '2026-12-03', 'day view')
            const tokyo = ct.visibleWindow(week, 'Asia/Tokyo')
            expectEqual(tokyo.startIso, '2026-11-29T15:00:00.000Z', `Tokyo start (${browserZone})`)
            expectEqual(tokyo.endIso, '2026-12-06T15:00:00.000Z', `Tokyo end (${browserZone})`)
            // New York: the week with the 23-hour day and the week with the 25-hour day.
            const spring = ct.visibleWindow(ct.visibleDays('2026-03-08', 'week'), NY)
            expectEqual(spring.startIso, '2026-03-02T05:00:00.000Z', 'spring start (EST)')
            expectEqual(spring.endIso, '2026-03-09T04:00:00.000Z', 'spring end (EDT)')
            const autumn = ct.visibleWindow(ct.visibleDays('2026-11-01', 'week'), NY)
            expectEqual(autumn.startIso, '2026-10-26T04:00:00.000Z', 'autumn start (EDT)')
            expectEqual(autumn.endIso, '2026-11-02T05:00:00.000Z', 'autumn end (EST)')
            expectEqual(ct.buildDayFrame('2026-03-08', NY).lengthMin, 1380, '23-hour day')
            expectEqual(ct.buildDayFrame('2026-11-01', NY).lengthMin, 1500, '25-hour day')
            expectEqual(ct.buildDayFrame('2026-12-03', NY).lengthMin, 1440, 'ordinary day')
          }
        } finally {
          if (previousTz === undefined) delete process.env.TZ
          else process.env.TZ = previousTz
        }
      },
    )

    await check(
      'T25b',
      'schedule grid: demo 3.3 / 3.4 (WEEKLY and ONCE) are placed by the account zone, whatever the browser zone',
      async () => {
        const previousTz = process.env.TZ
        try {
          for (const browserZone of ['UTC', 'America/Los_Angeles']) {
            process.env.TZ = browserZone
            reset()
            const { calendarTime: ct } = await load(server)
            const days = ct.visibleDays('2026-12-03', 'week')
            // ONCE 13:00–14:00 on Wednesday 02/12 (Asia/Ho_Chi_Minh, +07 = 06:00Z–07:00Z).
            const once = fixedEvent(
              1,
              'Khám răng',
              'ONCE',
              '2026-12-02T06:00:00Z',
              '2026-12-02T07:00:00Z',
            )
            // WEEKLY Wednesday 09:00–11:00: the backend sends one occurrence per week with the same ID.
            const weekly = [
              fixedEvent(2, 'Họp nhóm', 'WEEKLY', '2026-12-02T02:00:00Z', '2026-12-02T04:00:00Z'),
              fixedEvent(2, 'Họp nhóm', 'WEEKLY', '2026-12-09T02:00:00Z', '2026-12-09T04:00:00Z'),
            ]
            const layouts = layoutsOf(ct, [once, weekly[0]], [], days, HCM)
            const counts = layouts.map((layout) => layout.slices.length)
            expectEqual(counts.join(','), '0,0,2,0,0,0,0', `slices per day (${browserZone})`)
            const wed = layoutOf(layouts, '2026-12-02').slices
            expectEqual(wed[0].grid.topMin, 180, 'WEEKLY 09:00 → 180 min after 06:00')
            expectEqual(wed[0].grid.heightMin, 120, 'WEEKLY 2 hours')
            expectEqual(wed[1].grid.topMin, 420, 'ONCE 13:00 → 420 min after 06:00')
            expectEqual(wed[1].gridText, '13:00–14:00', 'ONCE label')
            expectEqual(wed[1].item.tag, 'Một lần', 'ONCE tag')
            expectEqual(wed[0].item.tag, 'Hằng tuần', 'WEEKLY tag')
            // Same ID on two weeks: the keys differ (ID + start instant).
            const items = ct.buildItems(weekly, [])
            expectEqual(new Set(items.map((i) => i.key)).size, 2, 'WEEKLY occurrence keys')
            expectEqual(
              layoutOf(
                layoutsOf(ct, weekly, [], ct.visibleDays('2026-12-10', 'week'), HCM),
                '2026-12-09',
              ).slices.length,
              1,
              'second Wednesday',
            )
          }
        } finally {
          if (previousTz === undefined) delete process.env.TZ
          else process.env.TZ = previousTz
        }
      },
    )

    await check(
      'T25c',
      'schedule grid: half-open day slices (ends at midnight, crosses midnight, starts before the range)',
      async () => {
        reset()
        const { calendarTime: ct } = await load(server)
        const days = ct.visibleDays('2026-12-02', 'day').concat(['2026-12-03'])
        // 23:00–00:00 (16:00Z–17:00Z): only on 02/12, shown as 24:00; nothing on 03/12.
        const ends = layoutsOf(
          ct,
          [fixedEvent(1, 'A', 'ONCE', '2026-12-02T16:00:00Z', '2026-12-02T17:00:00Z')],
          [],
          days,
          HCM,
        )
        expectEqual(ends[0].slices.length, 1, 'ends at midnight: first day')
        expectEqual(ends[1].slices.length, 0, 'ends at midnight: not on the next day')
        expectEqual(ends[0].slices[0].gridText, '23:00–24:00', 'ends at midnight label')
        // 23:00–01:00 (16:00Z–18:00Z): two slices, one per day.
        const across = layoutsOf(
          ct,
          [fixedEvent(2, 'B', 'ONCE', '2026-12-02T16:00:00Z', '2026-12-02T18:00:00Z')],
          [],
          days,
          HCM,
        )
        expectEqual(across[0].slices.length, 1, 'crossing: first day')
        expectEqual(across[1].slices.length, 1, 'crossing: second day')
        expectEqual(across[0].slices[0].continuesAfter, true, 'continues after')
        expectEqual(across[1].slices[0].continuesBefore, true, 'continues before')
        expectEqual(across[0].slices[0].gridText, '23:00–01:00 (+1)', 'crossing label')
        expectEqual(across[1].slices[0].grid, null, 'the part after midnight is before 06:00')
        expectEqual(across[1].slices[0].outside, true, 'the part after midnight is a chip')
        // Starts before the first visible day: only the visible part is sliced.
        const before = layoutsOf(
          ct,
          [fixedEvent(3, 'C', 'ONCE', '2026-12-01T10:00:00Z', '2026-12-02T10:00:00Z')],
          [],
          days,
          HCM,
        )
        expectEqual(before[0].slices.length, 1, 'starts before the range')
        expectEqual(before[0].slices[0].continuesBefore, true, 'continues before the range')
        // Items with an unreadable or empty range are dropped.
        expectEqual(
          ct.buildItems(
            [fixedEvent(4, 'D', 'ONCE', '2026-12-02T10:00:00Z', '2026-12-02T10:00:00Z')],
            [],
          ).length,
          0,
          'empty range',
        )
        expectEqual(
          ct.buildItems([fixedEvent(5, 'E', 'ONCE', 'nope', '2026-12-02T10:00:00Z')], []).length,
          0,
          'unreadable',
        )
      },
    )

    await check(
      'T25d',
      'schedule chips: outside 06:00–24:00 (02:00–03:00 alone, and 05:00–07:00 partly) and a fixed-event-only day',
      async () => {
        reset()
        const { calendarTime: ct, scheduleApi } = await load(server)
        const days = ['2026-12-02']
        // 02:00–03:00 Asia/Ho_Chi_Minh = 2026-12-01T19:00Z–20:00Z.
        const early = layoutsOf(
          ct,
          [fixedEvent(1, 'Họp sớm', 'ONCE', '2026-12-01T19:00:00Z', '2026-12-01T20:00:00Z')],
          [],
          days,
          HCM,
        )
        const chips = ct.outsideChips(early[0])
        expectEqual(chips.length, 1, 'one chip')
        expectEqual(chips[0].title, 'Họp sớm', 'chip title')
        expectEqual(chips[0].text, '02:00–03:00', 'chip time')
        expectEqual(chips[0].partial, false, 'nothing drawn in the grid')
        expectEqual(early[0].slices[0].grid, null, 'no grid block')
        // The page shows it instead of the empty state.
        const state = {
          ...scheduleApi.INITIAL_SCHEDULE_STATE,
          calendar: {
            status: 'ready',
            sessions: [],
            fixedEvents: [
              fixedEvent(1, 'Họp sớm', 'ONCE', '2026-12-01T19:00:00Z', '2026-12-01T20:00:00Z'),
            ],
          },
        }
        expectEqual(
          scheduleApi.deriveScheduleView(state).showEmptyState,
          false,
          'fixed-only: no empty state',
        )
        expectEqual(
          scheduleApi.deriveScheduleView({
            ...state,
            calendar: { status: 'ready', sessions: [], fixedEvents: [] },
          }).showEmptyState,
          true,
          'nothing at all: empty state',
        )
        // 05:00–07:00 (22:00Z–00:00Z): the part from 06:00 is drawn, the full range is in the chip.
        const partly = layoutsOf(
          ct,
          [fixedEvent(2, 'Sớm', 'ONCE', '2026-12-01T22:00:00Z', '2026-12-02T00:00:00Z')],
          [],
          days,
          HCM,
        )
        const slice = partly[0].slices[0]
        expectEqual(slice.grid.topMin, 0, 'drawn from 06:00')
        expectEqual(slice.grid.heightMin, 60, 'drawn 06:00–07:00')
        const partChips = ct.outsideChips(partly[0])
        expectEqual(partChips[0].text, '05:00–07:00', 'chip keeps the full range')
        expectEqual(partChips[0].partial, true, 'also drawn in the grid')
        expectEqual(slice.agendaText, '05:00–07:00', 'agenda keeps the full range')
      },
    )

    await check(
      'T25e',
      'schedule agenda: overlapping items are separate rows, only PROPOSED can be opened',
      async () => {
        reset()
        const { calendarTime: ct } = await load(server)
        const days = ['2026-12-02']
        const events = [
          fixedEvent(1, 'Trùng 1', 'ONCE', '2026-12-02T03:00:00Z', '2026-12-02T04:00:00Z'),
          fixedEvent(2, 'Trùng 2', 'ONCE', '2026-12-02T03:00:00Z', '2026-12-02T04:00:00Z'),
        ]
        const sessions = [
          committedSession(10, 'Đã chốt', '2026-12-02T03:30:00Z', '2026-12-02T04:30:00Z'),
          proposedSession(11, 'Đề xuất', '2026-12-02T03:30:00Z', '2026-12-02T04:30:00Z'),
        ]
        const layout = layoutsOf(ct, events, sessions, days, HCM)[0]
        const rows = ct.agendaRows(layout)
        expectEqual(rows.length, 4, 'four rows')
        expectEqual(new Set(rows.map((r) => r.key)).size, 4, 'distinct keys')
        expectEqual(rows.filter((r) => r.proposed !== null).length, 1, 'one editable row')
        expectEqual(
          rows.find((r) => r.proposed !== null).title,
          'Đề xuất',
          'the editable row is the PROPOSED session',
        )
        expectEqual(rows.find((r) => r.title === 'Đã chốt').label, 'Đã chốt', 'committed label')
        expectEqual(rows.find((r) => r.title === 'Trùng 1').label, 'Sự kiện cố định', 'fixed label')
        expectEqual(
          rows.every((r) => r.text.length > 0),
          true,
          'every row has its time',
        )
        expectEqual(
          Math.max(...layout.slices.map((s) => s.depth)) > 0,
          true,
          'blocks are staggered',
        )
        expectEqual(
          layout.slices.every((s) => s.grid !== null && s.grid.heightMin > 0),
          true,
          'every block is drawn',
        )
      },
    )

    await check(
      'T25f',
      'schedule DST outside the grid (New York): chip and agenda keep the true times, offsets and duration',
      async () => {
        reset()
        const { calendarTime: ct } = await load(server)
        // Fall back: 05:50Z = 01:50 EDT, 06:10Z = 01:10 EST (20 real minutes, the label goes back).
        const fall = layoutsOf(
          ct,
          [fixedEvent(1, 'Lặp', 'ONCE', '2026-11-01T05:50:00Z', '2026-11-01T06:10:00Z')],
          [],
          ['2026-11-01'],
          NY,
        )[0]
        expectEqual(fall.slices[0].grid, null, 'not drawn in the grid')
        const chips = ct.outsideChips(fall)
        expectEqual(chips.length, 1, 'one chip')
        expectEqual(chips[0].text, '01:50 GMT-4 → 01:10 GMT-5 (20 phút)', 'chip text')
        expectEqual(
          ct.agendaRows(fall)[0].text,
          '01:50 GMT-4 → 01:10 GMT-5 (20 phút)',
          'agenda text',
        )
        expectEqual(
          fall.indicator !== null && fall.indicator.startsWith('Đổi giờ'),
          true,
          'day indicator',
        )
        expectEqual(fall.frame.lengthMin, 1500, 'day length')
        // Spring forward: 06:30Z = 01:30 EST, 07:30Z = 03:30 EDT (60 real minutes).
        const spring = layoutsOf(
          ct,
          [fixedEvent(2, 'Nhảy', 'ONCE', '2026-03-08T06:30:00Z', '2026-03-08T07:30:00Z')],
          [],
          ['2026-03-08'],
          NY,
        )[0]
        expectEqual(
          ct.outsideChips(spring)[0].text,
          '01:30 GMT-5 → 03:30 GMT-4 (1 giờ)',
          'spring chip text',
        )
        // Two items inside the repeated hour: instant order, not label order.
        const two = layoutsOf(
          ct,
          [
            fixedEvent(3, 'Sau', 'ONCE', '2026-11-01T06:20:00Z', '2026-11-01T06:40:00Z'),
            fixedEvent(4, 'Trước', 'ONCE', '2026-11-01T05:20:00Z', '2026-11-01T05:40:00Z'),
          ],
          [],
          ['2026-11-01'],
          NY,
        )[0]
        expectEqual(
          ct
            .agendaRows(two)
            .map((r) => r.title)
            .join(','),
          'Trước,Sau',
          'instant order',
        )
        expectEqual(
          ct.agendaRows(two)[0].text,
          '01:20 GMT-4 → 01:40 GMT-4 (20 phút)',
          'first pass offset',
        )
        expectEqual(
          ct.agendaRows(two)[1].text,
          '01:20 GMT-5 → 01:40 GMT-5 (20 phút)',
          'second pass offset',
        )
      },
    )

    await check(
      'T25g',
      'schedule DST inside the grid (Santiago, 23:00–24:00 repeated): indicator, offsets, blocks never negative',
      async () => {
        reset()
        const { calendarTime: ct } = await load(server)
        const days = ['2026-04-03', '2026-04-04', '2026-04-05']
        const frame = ct.buildDayFrame('2026-04-04', SCL)
        expectEqual(frame.lengthMin, 1500, '25-hour day')
        expectEqual(frame.changes.length, 1, 'one change')
        expectEqual(frame.changes[0].fromOffset, -180, 'from GMT-3')
        expectEqual(frame.changes[0].toOffset, -240, 'to GMT-4')
        expectEqual(frame.changes[0].atMs, Date.parse('2026-04-05T03:00:00Z'), 'change instant')
        const events = [
          fixedEvent(1, 'Qua giờ', 'ONCE', '2026-04-05T01:30:00Z', '2026-04-05T03:30:00Z'),
          fixedEvent(2, 'Lần một', 'ONCE', '2026-04-05T02:10:00Z', '2026-04-05T02:40:00Z'),
          fixedEvent(3, 'Lần hai', 'ONCE', '2026-04-05T03:10:00Z', '2026-04-05T03:40:00Z'),
          fixedEvent(4, 'Sáng', 'ONCE', '2026-04-04T13:00:00Z', '2026-04-04T14:00:00Z'),
        ]
        const layouts = layoutsOf(ct, events, [], days, SCL)
        const day = layoutOf(layouts, '2026-04-04')
        expectEqual(
          day.indicator,
          'Đổi giờ: 24:00 GMT-3 → 23:00 GMT-4 (ngày dài 25 giờ)',
          'day indicator',
        )
        expectEqual(layoutOf(layouts, '2026-04-03').indicator, null, 'day before: no indicator')
        expectEqual(layoutOf(layouts, '2026-04-05').indicator, null, 'day after: no indicator')
        const byTitle = (title) => day.slices.find((s) => s.item.title === title)
        // Straddles the change: 22:30 GMT-3 → 23:30 GMT-4 is 2 real hours but only 1 hour on the labels.
        expectEqual(byTitle('Qua giờ').ambiguous, true, 'straddling item is ambiguous')
        expectEqual(byTitle('Qua giờ').gridText, '22:30 GMT-3 → 23:30 GMT-4', 'straddling label')
        expectEqual(
          byTitle('Qua giờ').agendaText,
          '22:30 GMT-3 → 23:30 GMT-4 (2 giờ)',
          'straddling agenda',
        )
        // No timed block: its bottom edge would imply 23:30 on the hour labels while the real end is 2 hours later.
        expectEqual(
          byTitle('Qua giờ').crossesOffset,
          true,
          'straddling item crosses the offset change',
        )
        expectEqual(
          byTitle('Qua giờ').grid,
          null,
          'no misleading timed block for the crossing item',
        )
        expectEqual(
          byTitle('Qua giờ').outside,
          false,
          'it starts inside the grid hours: not a chip either',
        )
        expectEqual(ct.outsideChips(day).length, 0, 'no chip for it')
        // It stays visible through the day indicator and the agenda row (both offsets, true elapsed time).
        expectEqual(day.indicator !== null, true, 'indicator stays')
        const crossingRow = ct.agendaRows(day).find((r) => r.title === 'Qua giờ')
        expectEqual(
          crossingRow.text,
          '22:30 GMT-3 → 23:30 GMT-4 (2 giờ)',
          'agenda row of the crossing item',
        )
        expectEqual(crossingRow.proposed, null, 'read-only')
        // The same wall-clock time twice: both are labelled with their offset, in instant order.
        expectEqual(byTitle('Lần một').gridText, '23:10 GMT-3 → 23:40 GMT-3', 'first pass label')
        expectEqual(byTitle('Lần hai').gridText, '23:10 GMT-4 → 23:40 GMT-4', 'second pass label')
        expectEqual(
          byTitle('Lần một').grid.topMin,
          byTitle('Lần hai').grid.topMin,
          'same label, same place',
        )
        expectEqual(
          ct
            .agendaRows(day)
            .map((r) => r.title)
            .join(','),
          'Sáng,Qua giờ,Lần một,Lần hai',
          'agenda in instant order',
        )
        // An ordinary item of that day: plain block label, offsets in the agenda.
        expectEqual(byTitle('Sáng').ambiguous, false, 'morning item is not ambiguous')
        expectEqual(byTitle('Sáng').gridText, '10:00–11:00', 'morning block label')
        expectEqual(
          byTitle('Sáng').agendaText,
          '10:00 GMT-3 → 11:00 GMT-3 (1 giờ)',
          'morning agenda',
        )
        // Items that do not cross the change keep their normal blocks.
        expectEqual(byTitle('Sáng').crossesOffset, false, 'morning does not cross')
        expectEqual(byTitle('Lần một').crossesOffset, false, 'first pass does not cross')
        expectEqual(byTitle('Lần hai').crossesOffset, false, 'second pass does not cross')
        for (const slice of day.slices.filter((s) => !s.crossesOffset)) {
          expectEqual(
            slice.grid !== null && slice.grid.heightMin > 0,
            true,
            `${slice.item.title} height`,
          )
          expectEqual(
            slice.grid.topMin + slice.grid.heightMin <= 1080,
            true,
            `${slice.item.title} stays in the grid`,
          )
        }
        // Across the change of day: 22:30 GMT-3 → 00:30 GMT-4 is cut at the real midnight (04:00Z).
        const split = layoutsOf(
          ct,
          [fixedEvent(5, 'Nửa đêm', 'ONCE', '2026-04-05T01:30:00Z', '2026-04-05T04:30:00Z')],
          [],
          days,
          SCL,
        )
        const first = layoutOf(split, '2026-04-04').slices[0]
        const second = layoutOf(split, '2026-04-05').slices[0]
        expectEqual(
          first.endMs,
          Date.parse('2026-04-05T04:00:00Z'),
          'first slice ends at the next midnight',
        )
        expectEqual(second.startMs, Date.parse('2026-04-05T04:00:00Z'), 'second slice starts at it')
        expectEqual(second.ambiguous, false, 'the second day is ordinary')
        // A midnight skipped by DST: Cairo 24/04/2026 starts at 01:00 and is 23 hours long.
        const cairo = ct.buildDayFrame('2026-04-24', 'Africa/Cairo')
        expectEqual(cairo.lengthMin, 1380, 'Cairo 23-hour day')
        expectEqual(
          ct.describeFrame(cairo),
          'Đổi giờ vào nửa đêm (ngày dài 23 giờ)',
          'Cairo indicator',
        )
      },
    )

    await check(
      'T25h',
      'schedule forms: repeated / missing local times, unchanged instants, Generate defaults in the account zone',
      async () => {
        const previousTz = process.env.TZ
        process.env.TZ = 'UTC'
        try {
          reset()
          const { calendarTime: ct, zoned } = await load(server)
          expectEqual(
            zoned.zonedLocalInstants('2026-11-01T01:30', NY).join(','),
            '2026-11-01T05:30:00.000Z,2026-11-01T06:30:00.000Z',
            'repeated: two instants',
          )
          expectEqual(zoned.zonedLocalInstants('2026-03-08T02:30', NY).length, 0, 'missing: none')
          expectEqual(
            zoned.zonedLocalInstants('2026-11-01T09:00', NY).join(','),
            '2026-11-01T14:00:00.000Z',
            'ordinary: one',
          )
          expectEqual(zoned.zonedLocalInstants('nope', NY).length, 0, 'malformed')
          expectEqual(
            zoned.zonedLocalInstants('2026-11-01T09:00', 'Not/AZone').length,
            0,
            'unknown zone',
          )
          // Existing helper unchanged.
          expectEqual(
            zoned.fromZonedLocalInput('2026-11-01T01:30', NY),
            '2026-11-01T05:30:00.000Z',
            'fromZonedLocalInput: first occurrence',
          )
          expectEqual(
            zoned.fromZonedLocalInput('2026-03-08T02:30', NY),
            null,
            'fromZonedLocalInput: missing',
          )
          // Unchanged field: the original instant is kept, even the second one of a repeated hour or one with seconds.
          const second = ct.resolveFormInput('2026-11-01T01:30', '2026-11-01T06:30:00.000Z', NY)
          expectEqual(second.kind, 'unchanged', 'unchanged kind')
          expectEqual(
            second.iso,
            '2026-11-01T06:30:00.000Z',
            'unchanged keeps the second occurrence',
          )
          expectEqual(
            ct.resolveFormInput('2026-12-03T17:00', '2026-12-03T10:00:30Z', HCM).iso,
            '2026-12-03T10:00:30Z',
            'unchanged keeps seconds',
          )
          // Changed to a repeated time: first occurrence, with both offsets for the note.
          const repeated = ct.resolveFormInput('2026-11-01T01:30', '2026-11-01T14:00:00.000Z', NY)
          expectEqual(repeated.kind, 'repeated', 'repeated kind')
          expectEqual(repeated.iso, '2026-11-01T05:30:00.000Z', 'repeated: first occurrence')
          expectEqual(repeated.offsets.join(','), 'GMT-4,GMT-5', 'repeated: offsets')
          // Changed to a time that does not exist, or malformed.
          expectEqual(ct.resolveFormInput('2026-03-08T02:30', null, NY).kind, 'missing', 'missing')
          expectEqual(
            ct.resolveFormInput('2026-03-08T02:30', '2026-03-08T12:00:00Z', NY).kind,
            'missing',
            'missing with an original',
          )
          for (const bad of [
            '',
            'abc',
            '2026-02-31T10:00',
            '2026-11-01T25:00',
            '2026-11-01T10:60',
          ]) {
            expectEqual(
              ct.resolveFormInput(bad, null, NY).kind,
              'invalid',
              `invalid ${JSON.stringify(bad)}`,
            )
          }
          expectEqual(
            ct.resolveFormInput('2026-12-03T10:00', null, HCM).iso,
            '2026-12-03T03:00:00.000Z',
            'ordinary',
          )
          // Generate defaults: next full local hour, then 7 civil days at the same wall-clock time.
          const hcm = ct.defaultGenerateWindow(Date.parse('2026-12-03T10:20:00Z'), HCM)
          expectEqual(hcm.startIso, '2026-12-03T11:00:00.000Z', 'default start (18:00 +07)')
          expectEqual(
            hcm.endIso,
            '2026-12-10T11:00:00.000Z',
            'default end (18:00 +07, 7 days later)',
          )
          const ny = ct.defaultGenerateWindow(Date.parse('2026-10-28T15:20:00Z'), NY)
          expectEqual(ny.startIso, '2026-10-28T16:00:00.000Z', 'NY default start (12:00 EDT)')
          expectEqual(
            ny.endIso,
            '2026-11-04T17:00:00.000Z',
            'NY default end keeps 12:00 across the DST change',
          )
          const gap = ct.defaultGenerateWindow(Date.parse('2026-03-01T06:20:00Z'), NY)
          expectEqual(gap.startIso, '2026-03-01T07:00:00.000Z', 'gap default start (02:00 EST)')
          expectEqual(
            gap.endIso,
            '2026-03-08T07:00:00.000Z',
            'a skipped end falls back to 7 × 24 hours',
          )
        } finally {
          if (previousTz === undefined) delete process.env.TZ
          else process.env.TZ = previousTz
        }
      },
    )

    // Controller: the zone guard, Retry, Refresh and account sync, late responses.
    const calendarBody = (zone, fixedEvents = [], sessions = []) =>
      json(200, {
        success: true,
        data: {
          start: '2026-11-29T17:00:00Z',
          end: '2026-12-06T17:00:00Z',
          ...(zone === undefined ? {} : { timezone: zone }),
          fixedEvents,
          sessions,
        },
      })
    const calendarCalls = () => calls.filter((c) => c.url.includes('/calendar'))
    const startScheduleController = async (publishedTo) => {
      reset({ [KEY]: 'fake-a' })
      const { scheduleApi } = await load(server)
      const gates = []
      useFakeFetch((req) => {
        if (!req.url.includes('/calendar')) return json(500, { success: false })
        const gate = deferred()
        gates.push(gate)
        return gate.promise
      })
      const controller = scheduleApi.createScheduleController((state) => {
        publishedTo.state = state
      })
      return { controller, gates, scheduleApi }
    }
    const WINDOW = ['2026-11-29T17:00:00.000Z', '2026-12-06T17:00:00.000Z']

    await check(
      'T25i',
      'schedule fixed events from GET /calendar: invalid ones dropped, zone checked, nothing shown on a zone problem',
      async () => {
        const seen = { state: null }
        const { controller, gates } = await startScheduleController(seen)
        const valid = fixedEvent(1, 'Họp', 'WEEKLY', '2026-12-02T02:00:00Z', '2026-12-02T04:00:00Z')
        const done = controller.setRange(...WINDOW, HCM)
        expectEqual(calendarCalls().length, 1, 'one Calendar request')
        gates[0].release(
          calendarBody(HCM, [
            valid,
            { ...valid, fixedEventId: 'x' },
            { ...valid, title: 5 },
            { ...valid, recurrenceType: 'DAILY' },
            { ...valid, fixedEventId: 3, endAt: valid.startAt },
            null,
            fixedEvent(2, 'Một lần', 'ONCE', '2026-12-03T06:00:00Z', '2026-12-03T07:00:00Z'),
          ]),
        )
        await done
        expectEqual(seen.state.calendar.status, 'ready', 'ready')
        expectEqual(
          seen.state.calendar.fixedEvents.map((e) => e.fixedEventId).join(','),
          '1,2',
          'only valid events kept',
        )
        // Zone problems: nothing is published as data.
        const seenB = { state: null }
        const second = await startScheduleController(seenB)
        const p1 = second.controller.setRange(...WINDOW, HCM)
        second.gates[0].release(calendarBody('Asia/Tokyo', [valid]))
        await p1
        expectEqual(seenB.state.calendar.status, 'zone-mismatch', 'mismatch')
        expectEqual(seenB.state.calendar.requested, HCM, 'requested zone')
        expectEqual(seenB.state.calendar.server, 'Asia/Tokyo', 'server zone')
        expectEqual(calendarCalls().length, 1, 'no automatic second request')
        expectEqual(
          calls.some((c) => c.url.includes('/users/me')),
          false,
          'the controller never reloads the profile',
        )
        for (const zoneValue of [undefined, '', 'Not/AZone']) {
          const seenC = { state: null }
          const third = await startScheduleController(seenC)
          const p = third.controller.setRange(...WINDOW, HCM)
          third.gates[0].release(calendarBody(zoneValue, [valid]))
          await p
          expectEqual(
            seenC.state.calendar.status,
            'zone-unverifiable',
            `unverifiable ${String(zoneValue)}`,
          )
        }
      },
    )

    await check(
      'T25j',
      'schedule Retry: clearRange, Refresh and account sync send no Calendar request; one request after the new range; late responses ignored',
      async () => {
        const seen = { state: null }
        const { controller, gates } = await startScheduleController(seen)
        // Mismatch, then Retry starts: the range is cleared at once.
        const first = controller.setRange(...WINDOW, HCM)
        gates[0].release(calendarBody('Asia/Tokyo'))
        await first
        expectEqual(seen.state.calendar.status, 'zone-mismatch', 'mismatch shown')
        controller.clearRange()
        expectEqual(seen.state.calendar.status, 'loading', 'cleared at once')
        await controller.refresh()
        await controller.syncWithStorage().done
        await settle()
        expectEqual(
          calendarCalls().length,
          1,
          'Refresh and account sync send nothing while the range is unset',
        )
        // The profile came back (same zone): one new request, computed for that zone.
        const retry = controller.setRange(...WINDOW, HCM)
        expectEqual(calendarCalls().length, 2, 'exactly one new request')
        const params = new URLSearchParams(calendarCalls()[1].url.split('?')[1])
        expectEqual(params.get('start'), WINDOW[0], 'new request start')
        expectEqual(params.get('end'), WINDOW[1], 'new request end')
        gates[1].release(calendarBody('Asia/Tokyo'))
        await retry
        expectEqual(seen.state.calendar.status, 'zone-mismatch', 'a new mismatch is shown again')
        expectEqual(seen.state.calendar.requested, HCM, 'new pair: requested')
        await settle()
        expectEqual(calendarCalls().length, 2, 'no loop after a new mismatch')
        // Zone changed: the next request carries the window of the new zone, and a matching answer is shown.
        controller.clearRange()
        const tokyoWindow = ['2026-11-29T15:00:00.000Z', '2026-12-06T15:00:00.000Z']
        const changed = controller.setRange(...tokyoWindow, 'Asia/Tokyo')
        expectEqual(
          new URLSearchParams(calendarCalls()[2].url.split('?')[1]).get('start'),
          tokyoWindow[0],
          'request uses the window of the new zone',
        )
        gates[2].release(
          calendarBody('Asia/Tokyo', [
            fixedEvent(1, 'A', 'ONCE', '2026-12-02T02:00:00Z', '2026-12-02T03:00:00Z'),
          ]),
        )
        await changed
        expectEqual(seen.state.calendar.status, 'ready', 'ready after a zone change')
      },
    )

    await check(
      'T25k',
      'schedule late responses: a response of a cleared or replaced request never changes the state',
      async () => {
        // Cleared (Retry or no profile): the late answer, matching or not, is dropped.
        for (const lateZone of [HCM, 'Asia/Tokyo']) {
          const seen = { state: null }
          const { controller, gates } = await startScheduleController(seen)
          const pending = controller.setRange(...WINDOW, HCM)
          controller.clearRange()
          gates[0].release(
            calendarBody(lateZone, [
              fixedEvent(1, 'A', 'ONCE', '2026-12-02T02:00:00Z', '2026-12-02T03:00:00Z'),
            ]),
          )
          await pending
          await settle()
          expectEqual(seen.state.calendar.status, 'loading', `late ${lateZone} after clearRange`)
        }
        // Replaced by a newer request that already succeeded: the older, mismatching answer is dropped.
        const seen = { state: null }
        const { controller, gates } = await startScheduleController(seen)
        const older = controller.setRange(...WINDOW, HCM)
        const newer = controller.setRange(...WINDOW, HCM)
        gates[1].release(
          calendarBody(HCM, [
            fixedEvent(7, 'Mới', 'ONCE', '2026-12-02T02:00:00Z', '2026-12-02T03:00:00Z'),
          ]),
        )
        await newer
        gates[0].release(calendarBody('Asia/Tokyo'))
        await older
        await settle()
        expectEqual(seen.state.calendar.status, 'ready', 'newer data kept')
        expectEqual(seen.state.calendar.fixedEvents[0].title, 'Mới', 'newer data kept (title)')
        // Newer mismatch: the pair shown is the newer one.
        const seenB = { state: null }
        const b = await startScheduleController(seenB)
        const first = b.controller.setRange(...WINDOW, HCM)
        const secondRun = b.controller.setRange(
          '2026-11-29T15:00:00.000Z',
          '2026-12-06T15:00:00.000Z',
          'Asia/Tokyo',
        )
        b.gates[1].release(calendarBody('Asia/Seoul'))
        await secondRun
        b.gates[0].release(calendarBody(HCM))
        await first
        expectEqual(seenB.state.calendar.status, 'zone-mismatch', 'newer mismatch shown')
        expectEqual(seenB.state.calendar.requested, 'Asia/Tokyo', 'newer requested zone')
        expectEqual(seenB.state.calendar.server, 'Asia/Seoul', 'newer server zone')
      },
    )

    await check(
      'T25l',
      'schedule account change: the new account has no range (its zone is unknown) and the old account answer is dropped',
      async () => {
        const seen = { state: null }
        const { controller, gates } = await startScheduleController(seen)
        const pending = controller.setRange(...WINDOW, HCM)
        store.set(KEY, 'fake-b')
        const sync = controller.syncWithStorage()
        expectEqual(sync.changed, true, 'account change detected')
        await sync.done
        gates[0].release(calendarBody('Asia/Tokyo'))
        await pending
        await settle()
        expectEqual(
          calendarCalls().length,
          1,
          'no Calendar request for the new account before its range is set',
        )
        expectEqual(seen.state.calendar.status, 'loading', 'the old answer was dropped')
        await controller.refresh()
        expectEqual(calendarCalls().length, 1, 'Refresh sends nothing without a range')
      },
    )

    await check(
      'T25m',
      'schedule zone state: waiting, profile failure and a profile without a valid zone are three different things',
      async () => {
        reset()
        const { calendarTime: ct } = await load(server)
        expectEqual(ct.resolveZoneState({ status: 'loading' }).kind, 'wait', 'loading waits')
        expectEqual(ct.resolveZoneState({ status: 'signed-out' }).kind, 'wait', 'signed-out waits')
        const failed = ct.resolveZoneState({ status: 'error', message: 'Lỗi mạng' })
        expectEqual(failed.kind, 'profile-error', 'failure is an error')
        expectEqual('zone' in failed, false, 'a failed profile never has a zone (no default zone)')
        const tokyo = ct.resolveZoneState({ status: 'ready', user: { timezone: 'Asia/Tokyo' } })
        expectEqual(tokyo.kind, 'zone', 'ready with a zone')
        expectEqual(tokyo.zone, 'Asia/Tokyo', 'the account zone')
        expectEqual(tokyo.fallback, false, 'no fallback')
        for (const timezone of [undefined, '', 'Not/AZone']) {
          const state = ct.resolveZoneState({ status: 'ready', user: { timezone } })
          expectEqual(state.kind, 'zone', `ready without a valid zone ${String(timezone)}`)
          expectEqual(state.zone, HCM, 'backend fallback after a successful profile')
          expectEqual(state.fallback, true, 'fallback flagged')
        }
        expectEqual(ct.checkServerZone(HCM, HCM), 'ok', 'same zone')
        expectEqual(ct.checkServerZone(HCM, 'Asia/Tokyo'), 'mismatch', 'other zone')
        expectEqual(ct.checkServerZone(HCM, undefined), 'unverifiable', 'no zone')
        expectEqual(ct.checkServerZone(HCM, 'Not/AZone'), 'unverifiable', 'invalid zone')
      },
    )

    // FIX-05: Confirm rejected with 409 STALE_VERSION reloads the proposal by its ID and never replays the POST.
    const ok = (data) => json(200, { success: true, data })
    const proposalBatch = (version, extra = {}) => ({
      proposalId: 5,
      version,
      status: 'PROPOSED',
      sessions: [
        {
          sessionId: 1,
          taskId: 1,
          taskTitle: 'T',
          startAt: '2026-12-02T02:00:00Z',
          endAt: '2026-12-02T03:00:00Z',
          status: 'PROPOSED',
          version: 1,
        },
      ],
      unscheduledTasks: [],
      ...extra,
    })
    const isConfirmPost = (r) => r.method === 'POST' && r.url.endsWith('/schedules/5/confirm')
    const isProposalGet = (r) => r.method === 'GET' && r.url.endsWith('/schedules/proposals/5')
    const confirmPosts = () => calls.filter(isConfirmPost)
    const proposalGets = () => calls.filter(isProposalGet)
    // `route.get` / `route.post` decide the answers; each test replaces them.
    const startStaleController = async (seen) => {
      reset({ [KEY]: 'fake-a' })
      const { scheduleApi } = await load(server)
      const route = {
        get: () => ok(proposalBatch(2)),
        post: () => stale(),
      }
      useFakeFetch((r) => {
        if (r.url.includes('/schedules/generate')) return ok(proposalBatch(1))
        if (r.url.includes('/calendar')) return calendarBody(HCM)
        if (isConfirmPost(r)) return route.post(r)
        if (isProposalGet(r)) return route.get(r)
        return json(500, { success: false })
      })
      const controller = scheduleApi.createScheduleController((state) => {
        seen.state = state
      })
      await controller.generate({})
      expectEqual(seen.state.proposal?.version, 1, 'proposal v1 on screen')
      return { controller, route }
    }

    await check(
      'T26a',
      'stale Confirm: one POST, one GET for the same ID, the fresh version shown, no automatic POST; a later explicit Confirm sends the fresh version',
      async () => {
        const seen = { state: null }
        const { controller, route } = await startStaleController(seen)
        expectEqual(await controller.confirm(), false, 'the stale Confirm failed')
        await settle()
        expectEqual(confirmPosts().length, 1, 'one Confirm POST')
        expectEqual(proposalGets().length, 1, 'one GET for the proposal just submitted')
        expectEqual(
          calls.some((c) => c.url.includes('/calendar')),
          false,
          'recovery does not depend on Calendar',
        )
        expectEqual(seen.state.proposal.version, 2, 'fresh version shown')
        expectEqual(seen.state.staleRecovery?.phase, 'review', 'review notice')
        expectEqual(seen.state.pageError, null, 'no page error')
        expectEqual(seen.state.isBusy, false, 'not busy')
        await settle()
        expectEqual(confirmPosts().length, 1, 'no automatic Confirm POST')
        route.post = () => ok(proposalBatch(3, { status: 'CONFIRMED' }))
        expectEqual(await controller.confirm(), true, 'explicit Confirm succeeds')
        expectEqual(confirmPosts().length, 2, 'second POST only after the click')
        expectEqual(JSON.parse(confirmPosts()[1].body).version, 2, 'it carries the fresh version')
        expectEqual(seen.state.proposal, null, 'proposal cleared after success')
        expectEqual(seen.state.staleRecovery, null, 'notice cleared after success')
      },
    )

    await check(
      'T26b',
      'stale Confirm: failed or old-version reload keeps Confirm locked with a retry; duplicate Confirm blocked',
      async () => {
        const seen = { state: null }
        const { controller, route } = await startStaleController(seen)
        route.get = () => json(500, { success: false, code: 'INTERNAL', message: 'boom' })
        await controller.confirm()
        await settle()
        expectEqual(seen.state.staleRecovery?.phase, 'failed', 'reload failed')
        expectEqual(seen.state.proposal.version, 1, 'the stale proposal stays, locked')
        expectEqual(await controller.confirm(), false, 'Confirm blocked while failed')
        expectEqual(confirmPosts().length, 1, 'no second POST')
        // The GET answers with the old version: still locked.
        route.get = () => ok(proposalBatch(1))
        controller.retryStaleRecovery()
        await settle()
        expectEqual(seen.state.staleRecovery?.phase, 'failed', 'old version keeps it locked')
        expectEqual(await controller.confirm(), false, 'Confirm still blocked')
        // Another proposal ID, or a missing version, never unlocks.
        route.get = () => ok(proposalBatch(9, { proposalId: 6 }))
        controller.retryStaleRecovery()
        await settle()
        expectEqual(seen.state.staleRecovery?.phase, 'failed', 'other ID keeps it locked')
        // A newer version unlocks, and only then.
        route.get = () => ok(proposalBatch(2))
        controller.retryStaleRecovery()
        await settle()
        expectEqual(seen.state.staleRecovery?.phase, 'review', 'newer version unlocks')
        expectEqual(seen.state.proposal.version, 2, 'fresh version shown')
        expectEqual(confirmPosts().length, 1, 'still one POST')
        // Duplicate in-flight Confirm: the second call sends nothing.
        const gate = deferred()
        route.post = () => gate.promise
        const first = controller.confirm()
        const second = await controller.confirm()
        expectEqual(second, false, 'duplicate Confirm blocked')
        expectEqual(confirmPosts().length, 2, 'only one more POST')
        gate.release(ok(proposalBatch(3, { status: 'CONFIRMED' })))
        expectEqual(await first, true, 'the first Confirm completes')
      },
    )

    await check(
      'T26c',
      'stale Confirm: 404 or a finalized proposal clears it with a page notice; loading blocks Confirm',
      async () => {
        for (const answer of [
          () => json(404, { success: false, code: 'NOT_FOUND', message: 'gone' }),
          () => ok(proposalBatch(2, { status: 'CONFIRMED' })),
          () => ok(proposalBatch(2, { status: 'CANCELLED' })),
        ]) {
          const seen = { state: null }
          const { controller, route } = await startStaleController(seen)
          const gate = deferred()
          route.get = () => gate.promise
          await controller.confirm()
          await settle()
          expectEqual(seen.state.staleRecovery?.phase, 'loading', 'loading')
          expectEqual(await controller.confirm(), false, 'Confirm blocked while loading')
          expectEqual(confirmPosts().length, 1, 'no POST while loading')
          gate.release(answer())
          await settle()
          expectEqual(seen.state.proposal, null, 'proposal cleared')
          expectEqual(seen.state.staleRecovery, null, 'no recovery left')
          expectEqual(typeof seen.state.pageError, 'string', 'page notice shown')
          expectEqual(await controller.confirm(), false, 'nothing to confirm')
          expectEqual(confirmPosts().length, 1, 'no POST afterwards')
        }
      },
    )

    await check(
      'T26d',
      'stale Confirm: a late recovery answer after an account switch changes nothing',
      async () => {
        const seen = { state: null }
        const { controller, route } = await startStaleController(seen)
        const gate = deferred()
        route.get = () => gate.promise
        await controller.confirm()
        await settle()
        store.set(KEY, 'fake-b')
        expectEqual(controller.syncWithStorage().changed, true, 'account switched')
        gate.release(ok(proposalBatch(2)))
        await settle()
        expectEqual(seen.state.proposal, null, 'the old proposal is not shown to the new account')
        expectEqual(seen.state.staleRecovery, null, 'no recovery for the new account')
        expectEqual(confirmPosts().length, 1, 'no POST for the new account')
        // A late failure is ignored too.
        const seenB = { state: null }
        const b = await startStaleController(seenB)
        const gateB = deferred()
        b.route.get = () => gateB.promise
        await b.controller.confirm()
        await settle()
        store.set(KEY, 'fake-c')
        b.controller.syncWithStorage()
        gateB.release(json(500, { success: false }))
        await settle()
        expectEqual(seenB.state.staleRecovery, null, 'late failure ignored')
        expectEqual(seenB.state.pageError, null, 'no page error from the old account')
      },
    )

    await check(
      'T26e',
      'stale Confirm: Refresh and a range change during recovery publish no stale data and never leave it loading',
      async () => {
        const sessionData = new Map()
        globalThis.window = {
          sessionStorage: {
            getItem: (k) => sessionData.get(k) ?? null,
            setItem: (k, v) => sessionData.set(k, String(v)),
            removeItem: (k) => sessionData.delete(k),
          },
        }
        try {
          const seen = { state: null }
          const { controller, route } = await startStaleController(seen)
          route.get = () => ok(proposalBatch(1))
          await controller.setRange(...WINDOW, HCM)
          const gate = deferred()
          route.get = () => gate.promise
          await controller.confirm()
          await settle()
          expectEqual(seen.state.staleRecovery?.phase, 'loading', 'loading')
          const getsBefore = proposalGets().length
          // Refresh and a range change while the recovery GET is pending.
          await controller.refresh()
          await controller.setRange('2026-12-06T17:00:00.000Z', '2026-12-13T17:00:00.000Z', HCM)
          expectEqual(proposalGets().length, getsBefore, 'no competing proposal GET')
          expectEqual(
            seen.state.proposal.version,
            1,
            'the stale proposal is not replaced by a load',
          )
          expectEqual(await controller.confirm(), false, 'Confirm still blocked')
          gate.release(ok(proposalBatch(2)))
          await settle()
          expectEqual(seen.state.staleRecovery?.phase, 'review', 'recovery finished, not stuck')
          expectEqual(seen.state.proposal.version, 2, 'fresh version shown')
          // Failed recovery: Refresh keeps it locked and Retry still works.
          const seenB = { state: null }
          const b = await startStaleController(seenB)
          b.route.get = () => ok(proposalBatch(1))
          await b.controller.setRange(...WINDOW, HCM)
          b.route.get = () => json(500, { success: false })
          await b.controller.confirm()
          await settle()
          expectEqual(seenB.state.staleRecovery?.phase, 'failed', 'failed')
          await b.controller.refresh()
          expectEqual(seenB.state.staleRecovery?.phase, 'failed', 'Refresh keeps it locked')
          expectEqual(await b.controller.confirm(), false, 'Confirm blocked after Refresh')
          b.route.get = () => ok(proposalBatch(2))
          b.controller.retryStaleRecovery()
          await settle()
          expectEqual(seenB.state.staleRecovery?.phase, 'review', 'Retry recovers')
        } finally {
          delete globalThis.window
        }
      },
    )

    await check(
      'T26g',
      'stale Confirm: an older Refresh proposal GET (404) is dropped while recovery runs; a failed recovery keeps the proposal, Confirm locked and Retry usable',
      async () => {
        const sessionData = new Map()
        globalThis.window = {
          sessionStorage: {
            getItem: (k) => sessionData.get(k) ?? null,
            setItem: (k, v) => sessionData.set(k, String(v)),
            removeItem: (k) => sessionData.delete(k),
          },
        }
        try {
          const seen = { state: null }
          const { controller, route } = await startStaleController(seen)
          route.get = () => ok(proposalBatch(1))
          await controller.setRange(...WINDOW, HCM)
          const refreshGate = deferred()
          const recoveryGate = deferred()
          const answers = [refreshGate, recoveryGate]
          route.get = () => answers.shift().promise
          const refreshing = controller.refresh()
          await settle()
          expectEqual(proposalGets().length, 2, 'the Refresh GET is in flight')
          await controller.confirm()
          await settle()
          expectEqual(seen.state.staleRecovery?.phase, 'loading', 'recovery started')
          expectEqual(proposalGets().length, 3, 'recovery sent its own GET')
          // The older Refresh GET answers 404 while recovery is pending.
          refreshGate.release(json(404, { success: false, code: 'NOT_FOUND', message: 'gone' }))
          await refreshing
          await settle()
          expectEqual(seen.state.proposal?.version, 1, 'the proposal stays visible')
          expectEqual(seen.state.staleRecovery?.phase, 'loading', 'recovery is untouched')
          expectEqual(seen.state.pageError, null, 'no notice from the dropped GET')
          // Recovery fails with a network error.
          recoveryGate.release(Promise.reject(new TypeError('network down')))
          await settle()
          expectEqual(seen.state.staleRecovery?.phase, 'failed', 'recovery failed')
          expectEqual(seen.state.proposal?.version, 1, 'the proposal is still visible')
          expectEqual(await controller.confirm(), false, 'Confirm stays locked')
          expectEqual(confirmPosts().length, 1, 'no second POST')
          route.get = () => ok(proposalBatch(2))
          controller.retryStaleRecovery()
          await settle()
          expectEqual(seen.state.staleRecovery?.phase, 'review', 'Retry still works')
          expectEqual(seen.state.proposal?.version, 2, 'fresh version shown')
        } finally {
          delete globalThis.window
        }
      },
    )

    await check(
      'T26f',
      'normal Confirm and non-stale constraint conflicts are unchanged',
      async () => {
        const seen = { state: null }
        const { controller, route } = await startStaleController(seen)
        route.post = () =>
          json(409, {
            success: false,
            code: 'CONSTRAINT_VIOLATION',
            message: 'x',
            data: { conflicts: [{ sessionId: 1, code: 'SESSION_OVERLAP', message: 'overlap' }] },
          })
        expectEqual(await controller.confirm(), false, 'conflict: not confirmed')
        await settle()
        expectEqual(seen.state.conflicts.length, 1, 'conflicts shown')
        expectEqual(seen.state.staleRecovery, null, 'no recovery')
        expectEqual(proposalGets().length, 0, 'no reload for a constraint conflict')
        expectEqual(seen.state.proposal.version, 1, 'the proposal is kept')
        route.post = () => ok(proposalBatch(2, { status: 'CONFIRMED' }))
        expectEqual(await controller.confirm(), true, 'a normal Confirm succeeds')
        expectEqual(seen.state.proposal, null, 'proposal cleared')
        expectEqual(confirmPosts().length, 2, 'one POST per click')
      },
    )

    // ---------- T33: QA v1.0.0 BUG-02/03/08: reload after a refused Edit/Delete/Discard, edit conflicts, stale conflicts ----------
    const qaCalendar = (conflicts = []) =>
      json(200, {
        success: true,
        data: {
          start: '2026-11-29T17:00:00Z',
          end: '2026-12-06T17:00:00Z',
          timezone: HCM,
          fixedEvents: [],
          sessions: [],
          conflicts,
        },
      })
    const qaActive = {
      conflictId: 70,
      sessionId: 99,
      taskId: 3,
      reasonCode: 'OUTSIDE_AVAILABILITY',
      cause: 'AVAILABILITY',
      detectedAt: '2026-12-01T00:00:00Z',
    }
    const qaWrites = () => calls.filter((c) => c.method !== 'GET')
    const qaCalendarGets = () => calls.filter((c) => c.url.includes('/calendar?'))
    /** Controller with proposal 5 v1 on screen and a loaded range; `route` answers every request. */
    const startQaController = async (seen, route) => {
      reset({ [KEY]: 'fake-a' })
      const { scheduleApi } = await load(server)
      useFakeFetch((r) => route(r))
      const controller = scheduleApi.createScheduleController((state) => {
        seen.state = state
      })
      await controller.setRange('2026-11-29T17:00:00Z', '2026-12-06T17:00:00Z', HCM)
      await controller.generate({})
      await settle()
      expectEqual(seen.state.proposal?.version, 1, 'proposal v1 on screen')
      calls = []
      return { controller, scheduleApi }
    }
    const qaRefusals = {
      404: () =>
        json(404, { success: false, code: 'RESOURCE_NOT_FOUND', message: 'Resource not found' }),
      '409 STALE_VERSION': () => stale(),
      '409 DATA_CONFLICT': () =>
        json(409, {
          success: false,
          code: 'DATA_CONFLICT',
          message: 'Proposal batch is no longer active',
        }),
    }
    const qaActions = {
      edit: (c) => c.editSession(1, '2026-12-02T02:00:00Z', '2026-12-02T03:00:00Z', 1),
      delete: (c) => c.deleteSession(1, 1),
      discard: (c) => c.discard(),
    }

    await check(
      'T33a',
      'Edit/Delete/Discard refused with 404 or 409 STALE_VERSION/DATA_CONFLICT: the write is sent once, the proposal is re-read by its ID, a PROPOSED answer replaces it, another status drops it and reloads Calendar',
      async () => {
        for (const [action, run] of Object.entries(qaActions)) {
          for (const [answer, refuse] of Object.entries(qaRefusals)) {
            for (const fresh of ['PROPOSED', 'CANCELLED']) {
              const what = `${action} ${answer} → ${fresh}`
              const seen = { state: null }
              const { controller } = await startQaController(seen, (r) => {
                if (r.url.includes('/schedules/generate')) return ok(proposalBatch(1))
                if (r.url.includes('/calendar?')) return qaCalendar()
                if (isProposalGet(r)) return ok(proposalBatch(2, { status: fresh }))
                return refuse()
              })
              expectEqual(await run(controller), false, `${what}: refused`)
              await settle()
              await settle()
              expectEqual(qaWrites().length, 1, `${what}: one write, never resent`)
              expectEqual(proposalGets().length, 1, `${what}: one GET of proposal 5`)
              if (fresh === 'PROPOSED') {
                expectEqual(seen.state.proposal?.version, 2, `${what}: fresh version shown`)
                expectEqual(qaCalendarGets().length, 0, `${what}: no Calendar reload needed`)
              } else {
                expectEqual(seen.state.proposal, null, `${what}: proposal dropped`)
                expectEqual(
                  seen.state.pageError,
                  'Đề xuất này không còn khả dụng. Hãy tạo lịch mới nếu cần.',
                  `${what}: gone message`,
                )
                expectEqual(qaCalendarGets().length, 1, `${what}: Calendar reloaded`)
              }
              expectEqual(seen.state.isBusy, false, `${what}: not busy`)
            }
          }
        }
      },
    )

    await check(
      'T33b',
      'Edit refused by 409 CONSTRAINT_VIOLATION keeps the reasons for the edit form (FIXED_EVENT_OVERLAP), does not reload, and Close clears them',
      async () => {
        const seen = { state: null }
        const { controller } = await startQaController(seen, (r) => {
          if (r.url.includes('/schedules/generate')) return ok(proposalBatch(1))
          if (r.url.includes('/calendar?')) return qaCalendar()
          return json(409, {
            success: false,
            code: 'CONSTRAINT_VIOLATION',
            message: 'The schedule violates one or more constraints',
            data: { conflicts: [{ sessionId: 1, code: 'FIXED_EVENT_OVERLAP', message: 'x' }] },
          })
        })
        await qaActions.edit(controller)
        await settle()
        expectEqual(seen.state.sessionConflicts.length, 1, 'one reason kept')
        expectEqual(seen.state.sessionConflicts[0].code, 'FIXED_EVENT_OVERLAP', 'the reason')
        expectEqual(
          seen.state.sessionError,
          'Không lưu được: thời gian mới vi phạm ràng buộc lịch.',
          'specific message, not the generic code',
        )
        expectEqual(seen.state.conflicts.length, 0, 'not shown as a Confirm rejection')
        expectEqual(proposalGets().length, 0, 'nothing re-read: the proposal did not change')
        controller.dismiss('sessionError')
        expectEqual(seen.state.sessionConflicts.length, 0, 'cleared with the error')
      },
    )

    const startRejectedConfirm = async (seen) => {
      const route = { calendar: () => qaCalendar([qaActive]) }
      const { controller, scheduleApi } = await startQaController(seen, (r) => {
        if (r.url.includes('/schedules/generate')) return ok(proposalBatch(1))
        if (r.url.includes('/calendar?')) return route.calendar(r)
        if (isProposalGet(r)) return ok(proposalBatch(1))
        if (isConfirmPost(r)) {
          return json(409, {
            success: false,
            code: 'CONSTRAINT_VIOLATION',
            message: 'The schedule violates one or more constraints',
            data: { conflicts: [{ sessionId: 1, code: 'OUTSIDE_AVAILABILITY', message: 'x' }] },
          })
        }
        return json(500, { success: false })
      })
      await controller.confirm()
      await settle()
      expectEqual(seen.state.conflicts.length, 1, 'Confirm rejection shown')
      const view = scheduleApi.deriveScheduleView(seen.state)
      expectEqual(view.calendarConflicts.length, 1, 'active server conflict shown')
      return { controller, scheduleApi, route }
    }

    await check(
      'T33c',
      'Refresh succeeds: the rejected-Confirm conflicts are cleared and the active list is replaced by the server answer',
      async () => {
        const seen = { state: null }
        const { controller, scheduleApi, route } = await startRejectedConfirm(seen)
        route.calendar = () => qaCalendar([])
        await controller.refresh()
        await settle()
        const view = scheduleApi.deriveScheduleView(seen.state)
        expectEqual(seen.state.conflicts.length, 0, 'Confirm rejection cleared')
        expectEqual(view.calendarConflicts.length, 0, 'resolved conflict gone')
        expectEqual(view.calendarConflictsOutdated, false, 'not outdated')
      },
    )

    await check(
      'T33d',
      'Refresh fails: nothing is shown as resolved: the rejection stays and the last active list of the same range is kept, marked outdated; another range keeps none',
      async () => {
        const seen = { state: null }
        const { controller, scheduleApi, route } = await startRejectedConfirm(seen)
        route.calendar = () =>
          json(500, { success: false, code: 'INTERNAL_ERROR', message: 'boom' })
        await controller.refresh()
        await settle()
        let view = scheduleApi.deriveScheduleView(seen.state)
        expectEqual(seen.state.calendar.status, 'error', 'Calendar error shown')
        expectEqual(seen.state.conflicts.length, 1, 'Confirm rejection kept')
        expectEqual(view.calendarConflicts.length, 1, 'last active list kept')
        expectEqual(view.calendarConflicts[0].conflictId, 70, 'the same conflict')
        expectEqual(view.calendarConflictsOutdated, true, 'marked outdated')
        await controller.setRange('2026-12-06T17:00:00Z', '2026-12-13T17:00:00Z', HCM)
        await settle()
        view = scheduleApi.deriveScheduleView(seen.state)
        expectEqual(view.calendarConflicts.length, 0, 'never carried to another week')
        expectEqual(view.calendarConflictsOutdated, false, 'nothing outdated to show')
      },
    )

    await check(
      'T33e',
      'The re-read itself fails: the proposal stays with a note, and no write is resent',
      async () => {
        const seen = { state: null }
        const { controller } = await startQaController(seen, (r) => {
          if (r.url.includes('/schedules/generate')) return ok(proposalBatch(1))
          if (r.url.includes('/calendar?')) return qaCalendar()
          if (isProposalGet(r))
            return json(500, { success: false, code: 'INTERNAL_ERROR', message: 'boom' })
          return stale()
        })
        await qaActions.delete(controller)
        await settle()
        await settle()
        expectEqual(qaWrites().length, 1, 'one write')
        expectEqual(seen.state.proposal?.version, 1, 'proposal kept')
        expectEqual(
          seen.state.proposalError?.startsWith('Không tải lại được đề xuất.'),
          true,
          'retry note',
        )
      },
    )

    // ---------- T27: in-app notifications (WP-1): bell badge, list, mark one / all, account switch ----------

    // Earlier checks may delete the fake window; the token store needs it again (same as at start-up).
    Object.defineProperty(globalThis, 'window', {
      value: globalThis,
      configurable: true,
      writable: true,
    })

    const N_COUNT = '/api/v1/notifications/unread-count'
    const isNCount = (req) => req.method === 'GET' && req.url === N_COUNT
    const isNList = (req) => req.method === 'GET' && req.url.startsWith('/api/v1/notifications?')
    const isNRead = (req, id) =>
      req.method === 'PATCH' && req.url === `/api/v1/notifications/${id}/read`
    const isNReadAll = (req) =>
      req.method === 'PATCH' && req.url === '/api/v1/notifications/read-all'
    const nRow = (id, isRead = false) => ({
      id,
      type: 'TASK_ASSIGNED',
      title: `N${id}`,
      content: 'c',
      referenceType: 'TASK_ASSIGNMENT',
      referenceId: id,
      isRead,
      readAt: isRead ? '2026-12-01T00:00:00Z' : null,
      createdAt: '2026-12-01T00:00:00Z',
    })
    const nPage = (rows, page = 0, totalPages = 1) =>
      json(200, {
        success: true,
        data: {
          content: rows,
          page,
          size: 20,
          totalElements: rows.length,
          totalPages,
          last: page + 1 >= totalPages,
        },
      })
    const nCount = (count) => json(200, { success: true, data: { count } })
    const nNotFound = () => json(404, { success: false, code: 'RESOURCE_NOT_FOUND', message: 'x' })
    const nSettle = async () => {
      for (let i = 0; i < 8; i += 1) await settle()
    }
    /** A fake backend with one notification table per bearer token; `custom` may answer first. */
    function notificationBackend(tables, custom = () => undefined) {
      return (req) => {
        const early = custom(req)
        if (early !== undefined) return early
        const rows = tables[req.auth ?? '']
        if (!rows) return json(401, { success: false, code: 'UNAUTHENTICATED', message: 'x' })
        if (isNCount(req)) return nCount(rows.filter((r) => !r.isRead).length)
        if (isNList(req)) return nPage(rows.map((r) => ({ ...r })))
        const one = /\/notifications\/(\d+)\/read$/.exec(req.url)
        if (req.method === 'PATCH' && one) {
          const row = rows.find((r) => r.id === Number(one[1]))
          if (!row) return nNotFound()
          if (!row.isRead) Object.assign(row, { isRead: true, readAt: '2026-12-01T01:00:00Z' })
          return noContent()
        }
        if (isNReadAll(req)) {
          rows.forEach((r) => {
            if (!r.isRead) Object.assign(r, { isRead: true, readAt: '2026-12-01T01:00:00Z' })
          })
          return noContent()
        }
        return json(500, { success: false, code: 'INTERNAL_ERROR', message: 'x' })
      }
    }
    /** Starts the bell and opens the list as `token`. */
    async function startNotificationsAs(token, tables, custom) {
      reset({ [KEY]: token })
      const m = await load(server)
      useFakeFetch(notificationBackend(tables, custom))
      m.notifications.startNotifications()
      m.notifications.openNotificationList()
      await nSettle()
      return m
    }
    const nSnap = (m) => m.notifications.getNotificationsSnapshot()
    const nIds = (m) =>
      nSnap(m)
        .list.items.map((i) => i.id)
        .join()
    const nCalls = (pred) => calls.filter(pred).length

    await check(
      'T27a',
      'notifications: exact GETs with the token; badge and list come from the server',
      async () => {
        const m = await startNotificationsAs('fake-a', {
          'Bearer fake-a': [nRow(1), nRow(2, true)],
        })
        try {
          expectEqual(
            calls.some((c) => c.url === N_COUNT && c.auth === 'Bearer fake-a'),
            true,
            'count GET',
          )
          expectEqual(
            calls.some(
              (c) => c.url === '/api/v1/notifications?page=0&size=20' && c.auth === 'Bearer fake-a',
            ),
            true,
            'list GET',
          )
          expectEqual(nSnap(m).unread, 1, 'unread comes from the server')
          expectEqual(nIds(m), '1,2', 'items')
          expectEqual(nSnap(m).list.status, 'ready', 'status')
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    await check(
      'T27b',
      'notifications: mark one sends one PATCH, refreshes badge and list, repeat sends nothing',
      async () => {
        const table = [nRow(1), nRow(2)]
        const m = await startNotificationsAs('fake-a', { 'Bearer fake-a': table })
        try {
          expectEqual(nSnap(m).unread, 2, 'unread before')
          const countsBefore = nCalls(isNCount)
          expectEqual((await m.notifications.markNotificationAsRead(1)).status, 'ok', 'mark')
          expectEqual(
            nCalls((c) => isNRead(c, 1)),
            1,
            'PATCH sent once',
          )
          expectEqual(nCalls(isNCount) > countsBefore, true, 'badge re-read from the server')
          expectEqual(nSnap(m).unread, 1, 'unread after')
          expectEqual(nSnap(m).list.items.find((i) => i.id === 1)?.isRead, true, 'row is read')
          expectEqual((await m.notifications.markNotificationAsRead(1)).status, 'ignored', 'repeat')
          expectEqual(
            (await m.notifications.markNotificationAsRead(999)).status,
            'ignored',
            'unknown id',
          )
          expectEqual(
            nCalls((c) => isNRead(c, 1)),
            1,
            'no second PATCH',
          )
          expectEqual(
            nCalls((c) => isNRead(c, 999)),
            0,
            'no PATCH for an unknown id',
          )
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    await check(
      'T27c',
      'notifications: a row busy during its PATCH is never sent twice',
      async () => {
        const gate = deferred()
        const m = await startNotificationsAs('fake-a', { 'Bearer fake-a': [nRow(1)] }, (req) =>
          isNRead(req, 1) ? gate.promise : undefined,
        )
        try {
          const first = m.notifications.markNotificationAsRead(1)
          expectEqual(nSnap(m).busyIds.join(), '1', 'busy')
          expectEqual((await m.notifications.markNotificationAsRead(1)).status, 'ignored', 'second')
          expectEqual(
            nCalls((c) => isNRead(c, 1)),
            1,
            'one PATCH while busy',
          )
          gate.release(noContent())
          expectEqual((await first).status, 'ok', 'result')
          expectEqual(nSnap(m).busyIds.length, 0, 'not busy after')
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    await check(
      'T27d',
      'notifications: a missing row (404) reloads the server list and reports the error',
      async () => {
        const table = [nRow(1), nRow(2)]
        const m = await startNotificationsAs('fake-a', { 'Bearer fake-a': table })
        try {
          table.splice(0, 1)
          const result = await m.notifications.markNotificationAsRead(1)
          expectEqual(result.status, 'error', 'result')
          expectEqual(result.error?.status, 404, 'status')
          expectEqual(nIds(m), '2', 'list reloaded from the server')
          expectEqual(nSnap(m).unread, 1, 'badge reloaded')
          expectEqual(nSnap(m).busyIds.length, 0, 'not busy')
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    await check(
      'T27e',
      'notifications: other failures keep the list and are reported',
      async () => {
        const m = await startNotificationsAs('fake-a', { 'Bearer fake-a': [nRow(1)] }, (req) =>
          isNRead(req, 1)
            ? json(500, { success: false, code: 'INTERNAL_ERROR', message: 'x' })
            : undefined,
        )
        try {
          const result = await m.notifications.markNotificationAsRead(1)
          expectEqual(result.status, 'error', 'result')
          expectEqual(nSnap(m).list.items[0].isRead, false, 'row unchanged')
          expectEqual(nSnap(m).busyIds.length, 0, 'actionable again')
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    await check(
      'T27f',
      'notifications: mark all sends one PATCH, badge goes to 0, later rows stay unread',
      async () => {
        const table = [nRow(1), nRow(2), nRow(3, true)]
        const m = await startNotificationsAs('fake-a', { 'Bearer fake-a': table })
        try {
          expectEqual(nSnap(m).unread, 2, 'unread before')
          expectEqual((await m.notifications.markAllNotificationsAsRead()).status, 'ok', 'mark all')
          expectEqual(nCalls(isNReadAll), 1, 'one PATCH')
          expectEqual(nSnap(m).unread, 0, 'unread after')
          expectEqual(
            nSnap(m).list.items.every((i) => i.isRead),
            true,
            'all rows read',
          )
          table.push(nRow(4))
          expectEqual(await m.notifications.refreshNotifications(), 'ok', 'refresh')
          expectEqual(nSnap(m).unread, 1, 'a later row is unread')
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    await check('T27g', 'notifications: mark all is not sent twice while in flight', async () => {
      const gate = deferred()
      const m = await startNotificationsAs('fake-a', { 'Bearer fake-a': [nRow(1)] }, (req) =>
        isNReadAll(req) ? gate.promise : undefined,
      )
      try {
        const first = m.notifications.markAllNotificationsAsRead()
        expectEqual(nSnap(m).markingAll, true, 'marking')
        expectEqual(
          (await m.notifications.markAllNotificationsAsRead()).status,
          'ignored',
          'second',
        )
        expectEqual(nCalls(isNReadAll), 1, 'one PATCH')
        gate.release(noContent())
        expectEqual((await first).status, 'ok', 'result')
        expectEqual(nSnap(m).markingAll, false, 'done')
      } finally {
        m.notifications.stopNotifications()
      }
    })

    await check(
      'T27h',
      'notifications: account switch drops the old account at once and ignores late responses',
      async () => {
        const listGate = deferred()
        const countGate = deferred()
        const tables = { 'Bearer fake-a': [nRow(1), nRow(2)], 'Bearer fake-b': [nRow(9)] }
        const m = await startNotificationsAs('fake-a', tables)
        try {
          expectEqual(nIds(m), '1,2', 'account A loaded')
          expectEqual(nSnap(m).unread, 2, 'account A badge')
          // Account A's next GETs are held; the switch to B happens meanwhile.
          useFakeFetch(
            notificationBackend(tables, (req) => {
              if (req.auth !== 'Bearer fake-a') return undefined
              if (isNList(req)) return listGate.promise
              if (isNCount(req)) return countGate.promise
              return undefined
            }),
          )
          const reloading = m.notifications.refreshNotifications()
          await nSettle()
          m.auth.setToken('fake-b')
          // Account A's rows and count are gone before B answers, then B's data is shown.
          expectEqual(nIds(m), '', 'nothing of account A right after the switch')
          expectEqual(nSnap(m).unread, null, 'no badge of account A right after the switch')
          await nSettle()
          expectEqual(nIds(m), '9', 'account B list')
          expectEqual(nSnap(m).unread, 1, 'account B badge')
          // A's late answers arrive now and change nothing.
          listGate.release(nPage([nRow(1), nRow(2)]))
          countGate.release(nCount(2))
          expectEqual(await reloading, 'stale', 'the old reload is stale')
          await nSettle()
          expectEqual(nIds(m), '9', 'late list ignored')
          expectEqual(nSnap(m).unread, 1, 'late count ignored')
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    await check(
      'T27i',
      'notifications: a PATCH of the old account that ends after a switch is stale and reloads nothing for it',
      async () => {
        const gate = deferred()
        const tables = { 'Bearer fake-a': [nRow(1)], 'Bearer fake-b': [nRow(9)] }
        const m = await startNotificationsAs('fake-a', tables, (req) =>
          isNRead(req, 1) ? gate.promise : undefined,
        )
        try {
          const pending = m.notifications.markNotificationAsRead(1)
          m.auth.setToken('fake-b')
          await nSettle()
          const callsBefore = calls.length
          gate.release(noContent())
          expectEqual((await pending).status, 'stale', 'result')
          await nSettle()
          expectEqual(
            calls.slice(callsBefore).every((c) => c.auth !== 'Bearer fake-a'),
            true,
            'no request of the old account after the switch',
          )
          expectEqual(nIds(m), '9', 'account B list untouched')
          expectEqual(nSnap(m).busyIds.length, 0, 'no busy row carried over')
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    await check(
      'T27j',
      'notifications: signing out clears the data and sends no request',
      async () => {
        const m = await startNotificationsAs('fake-a', { 'Bearer fake-a': [nRow(1)] })
        try {
          const before = calls.length
          m.auth.clearToken()
          await nSettle()
          expectEqual(nSnap(m).unread, null, 'badge cleared')
          expectEqual(nSnap(m).list.items.length, 0, 'list cleared')
          expectEqual(calls.length, before, 'no request without a token')
          expectEqual((await m.notifications.markNotificationAsRead(1)).status, 'stale', 'no write')
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    await check(
      'T27k',
      'notifications: the newest GET wins and a failed list keeps the last good page',
      async () => {
        const m = await startNotificationsAs('fake-a', { 'Bearer fake-a': [nRow(1)] })
        try {
          useFakeFetch(() => json(500, { success: false, code: 'INTERNAL_ERROR', message: 'x' }))
          expectEqual(await m.notifications.refreshNotifications(), 'error', 'refresh')
          expectEqual(nSnap(m).list.status, 'error', 'error state')
          expectEqual(nIds(m), '1', 'last good page kept')
          expectEqual(nSnap(m).unread, 1, 'last good badge kept')
          const older = deferred()
          const newer = deferred()
          const answers = [older, newer]
          useFakeFetch((req) => (isNList(req) ? answers.shift().promise : nCount(1)))
          const firstLoad = m.notifications.refreshNotifications()
          const secondLoad = m.notifications.refreshNotifications()
          newer.release(nPage([nRow(7)]))
          await secondLoad
          older.release(nPage([nRow(5)]))
          await firstLoad
          expectEqual(nIds(m), '7', 'the older answer did not overwrite the newer one')
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    await check(
      'T27l',
      'notifications: pages are requested by number and links go to the approved pages',
      async () => {
        const m = await startNotificationsAs('fake-a', { 'Bearer fake-a': [nRow(1)] })
        try {
          await m.notifications.goToNotificationPage(2)
          expectEqual(
            calls.some((c) => c.url === '/api/v1/notifications?page=2&size=20'),
            true,
            'page 2 GET',
          )
          await m.notifications.goToNotificationPage(-1)
          expectEqual(
            nCalls((c) => c.url.includes('page=-1')),
            0,
            'negative page never sent',
          )
          const api = m.notificationsApi
          expectEqual(api.notificationLink('TASK_ASSIGNED'), '/groups/inbox', 'TASK_ASSIGNED')
          expectEqual(api.notificationLink('SCHEDULE_PROPOSAL_READY'), '/schedule', 'proposal')
          expectEqual(api.notificationLink('TASK_OVERDUE'), null, 'no link for other types')
          expectEqual(api.readUnreadCount({ count: -1 }), null, 'negative count refused')
          expectEqual(api.readUnreadCount({ count: 3 }), 3, 'valid count')
        } finally {
          m.notifications.stopNotifications()
        }
      },
    )

    // ---------- T28: read-only group tasks (WP-2b) ----------

    // Some T26 checks fake and then delete `window`; the token subscription of the stores below needs it.
    if (!('window' in globalThis)) {
      Object.defineProperty(globalThis, 'window', {
        value: globalThis,
        configurable: true,
        writable: true,
      })
    }

    const gtTask = (id, extra = {}) => ({
      id,
      title: `Task ${id}`,
      deadline: '2026-12-03T10:00:00Z',
      priority: 'HIGH',
      status: 'TODO',
      estimatedDurationMinutes: 30,
      assignee: null,
      ...extra,
    })
    const gtPage = (ids, page, totalPages, totalElements) =>
      json(200, {
        success: true,
        data: {
          content: ids.map((id) => gtTask(id)),
          page,
          size: 20,
          totalElements,
          totalPages,
          last: page >= totalPages - 1,
        },
      })
    const gtDetail = (id) =>
      json(200, { success: true, data: { ...gtTask(id), description: `About ${id}` } })

    await check('T28a', 'group tasks: exact list and detail requests with the token', async () => {
      reset({ [KEY]: 'fake-a' })
      const { groupTasksStore } = await load(server)
      useFakeFetch((req) =>
        req.url.includes('/tasks/')
          ? gtDetail(5)
          : json(200, {
              success: true,
              data: {
                content: [
                  gtTask(5, {
                    assignee: { userId: 2, displayName: 'B', assignmentStatus: 'PENDING' },
                  }),
                  gtTask(4),
                ],
                page: 0,
                size: 20,
                totalElements: 2,
                totalPages: 1,
                last: true,
              },
            }),
      )
      try {
        groupTasksStore.openGroupTasks(7)
        expectEqual(groupTasksStore.getGroupTasksSnapshot().status, 'loading', 'status at open')
        await settle()
        expectEqual(calls.length, 1, 'GET count')
        expectEqual(calls[0].url, '/api/v1/groups/7/tasks?page=0&size=20', 'list URL')
        expectEqual(calls[0].method, 'GET', 'method')
        expectEqual(calls[0].auth, 'Bearer fake-a', 'Authorization')
        const snap = groupTasksStore.getGroupTasksSnapshot()
        expectEqual(snap.status, 'ready', 'status')
        expectEqual(snap.tasks.length, 2, 'rows')
        expectEqual(snap.tasks[0].assignee.displayName, 'B', 'assignee shown')
        expectEqual(snap.tasks[1].assignee, null, 'unassigned stays null')
        groupTasksStore.openTaskDetail(5)
        expectEqual(
          groupTasksStore.getGroupTasksSnapshot().detail.status,
          'loading',
          'detail loading',
        )
        await settle()
        expectEqual(calls[1].url, '/api/v1/groups/7/tasks/5', 'detail URL')
        const detail = groupTasksStore.getGroupTasksSnapshot().detail
        expectEqual(detail.status, 'ready', 'detail status')
        expectEqual(detail.task.description, 'About 5', 'description')
        groupTasksStore.closeTaskDetail()
        expectEqual(groupTasksStore.getGroupTasksSnapshot().detail.status, 'closed', 'closed')
      } finally {
        groupTasksStore.closeGroupTasks()
      }
    })

    await check('T28b', 'group tasks: labels, null assignee text and error messages', async () => {
      reset()
      const { groupTaskLabels, api } = await load(server)
      expectEqual(groupTaskLabels.unassignedLabel(), 'Chưa phân công', 'unassigned')
      expectEqual(groupTaskLabels.assignmentStatusLabel('PENDING'), 'Chờ chấp nhận', 'pending')
      expectEqual(groupTaskLabels.assignmentStatusLabel('ACCEPTED'), 'Đã chấp nhận', 'accepted')
      const forbiddenError = new api.ApiError(403, 'FORBIDDEN', 'x')
      const missing = new api.ApiError(404, 'RESOURCE_NOT_FOUND', 'x')
      expectEqual(
        groupTaskLabels.groupTaskErrorOf(forbiddenError, 'list'),
        'Bạn không phải thành viên của nhóm này.',
        '403',
      )
      expectEqual(
        groupTaskLabels.groupTaskErrorOf(missing, 'detail'),
        'Không tìm thấy công việc này trong nhóm.',
        '404 detail',
      )
      expectEqual(
        groupTaskLabels.groupTaskErrorOf(new Error('offline'), 'list').startsWith('Không kết nối'),
        true,
        'network',
      )
    })

    await check(
      'T28c',
      'group tasks: deadline text uses the account zone, not the browser zone',
      async () => {
        reset()
        const { taskTime } = await load(server)
        const previousTz = process.env.TZ
        process.env.TZ = 'UTC'
        try {
          const iso = '2026-12-03T17:30:00Z'
          expectEqual(
            taskTime.formatTaskDateTime(iso, 'Asia/Ho_Chi_Minh'),
            '00:30 04/12/2026',
            '+07',
          )
          expectEqual(
            taskTime.formatTaskDateTime(iso, 'America/New_York'),
            '12:30 03/12/2026',
            '-05',
          )
          expectEqual(
            taskTime.formatTaskDateTime(null, 'Asia/Ho_Chi_Minh', 'none'),
            'none',
            'no deadline',
          )
        } finally {
          if (previousTz === undefined) delete process.env.TZ
          else process.env.TZ = previousTz
        }
      },
    )

    await check(
      'T28d',
      'group tasks: paging clears the rows, newest GET wins, no mixed pages',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groupTasksStore } = await load(server)
        const second = deferred()
        let count = 0
        useFakeFetch(() => {
          count += 1
          if (count === 1) return gtPage([40, 39], 0, 3, 5)
          if (count === 2) return second.promise
          return gtPage([20, 19], 2, 3, 5)
        })
        try {
          groupTasksStore.openGroupTasks(7)
          await settle()
          groupTasksStore.goToTasksPage(1)
          const moved = groupTasksStore.getGroupTasksSnapshot()
          expectEqual(moved.status, 'loading', 'status after paging')
          expectEqual(moved.tasks.length, 0, 'rows cleared at once')
          groupTasksStore.goToTasksPage(2)
          await settle()
          expectEqual(calls[1].url, '/api/v1/groups/7/tasks?page=1&size=20', 'page 1 URL')
          expectEqual(calls[2].url, '/api/v1/groups/7/tasks?page=2&size=20', 'page 2 URL')
          second.release(gtPage([30, 29], 1, 3, 5))
          await settle()
          const snap = groupTasksStore.getGroupTasksSnapshot()
          expectEqual(snap.page, 2, 'page stays the newest')
          expectEqual(
            snap.tasks.map((t) => t.id).join(','),
            '20,19',
            'rows of the newest page only',
          )
        } finally {
          groupTasksStore.closeGroupTasks()
        }
      },
    )

    await check(
      'T28e',
      'group tasks: a late list/detail after switching group or closing changes nothing',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groupTasksStore } = await load(server)
        const listGate = deferred()
        const detailGate = deferred()
        useFakeFetch((req) => {
          if (req.url.includes('/groups/7/tasks/')) return detailGate.promise
          if (req.url.startsWith('/api/v1/groups/7/tasks')) return listGate.promise
          return gtPage([100], 0, 1, 1)
        })
        try {
          groupTasksStore.openGroupTasks(7)
          groupTasksStore.openGroupTasks(8)
          await settle()
          expectEqual(
            groupTasksStore
              .getGroupTasksSnapshot()
              .tasks.map((t) => t.id)
              .join(','),
            '100',
            'group 8 rows',
          )
          listGate.release(gtPage([1, 2], 0, 1, 2))
          await settle()
          expectEqual(
            groupTasksStore
              .getGroupTasksSnapshot()
              .tasks.map((t) => t.id)
              .join(','),
            '100',
            'late group 7 list dropped',
          )
          // Detail requested in group 8 is dropped once the dialog closes.
          useFakeFetch((req) =>
            req.url.includes('/tasks/9') ? detailGate.promise : gtPage([100], 0, 1, 1),
          )
          groupTasksStore.openTaskDetail(9)
          groupTasksStore.closeTaskDetail()
          detailGate.release(gtDetail(9))
          await settle()
          expectEqual(
            groupTasksStore.getGroupTasksSnapshot().detail.status,
            'closed',
            'closed detail stays closed',
          )
          // And after the panel closes, nothing is restored.
          const lateList = deferred()
          useFakeFetch(() => lateList.promise)
          groupTasksStore.openGroupTasks(8)
          groupTasksStore.closeGroupTasks()
          lateList.release(gtPage([5], 0, 1, 1))
          await settle()
          expectEqual(groupTasksStore.getGroupTasksSnapshot().status, 'idle', 'idle after close')
          expectEqual(
            groupTasksStore.getGroupTasksSnapshot().tasks.length,
            0,
            'no rows after close',
          )
        } finally {
          groupTasksStore.closeGroupTasks()
        }
      },
    )

    await check(
      'T28f',
      'group tasks: a late response of the old account is dropped after a token change',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groupTasksStore, auth } = await load(server)
        const oldList = deferred()
        const oldDetail = deferred()
        let count = 0
        useFakeFetch((req) => {
          count += 1
          if (req.auth === 'Bearer fake-a' && req.url.includes('/tasks/')) return oldDetail.promise
          if (req.auth === 'Bearer fake-a' && count === 1) return gtPage([1], 0, 1, 1)
          if (req.auth === 'Bearer fake-a') return oldList.promise
          return gtPage([900], 0, 1, 1)
        })
        try {
          groupTasksStore.openGroupTasks(7)
          await settle()
          groupTasksStore.openTaskDetail(1)
          groupTasksStore.reloadGroupTasks()
          auth.setToken('fake-b')
          await settle()
          const afterSwitch = groupTasksStore.getGroupTasksSnapshot()
          expectEqual(afterSwitch.detail.status, 'closed', 'detail of the old account closed')
          expectEqual(afterSwitch.tasks.map((t) => t.id).join(','), '900', 'new account rows')
          oldList.release(gtPage([1, 2, 3], 0, 1, 3))
          oldDetail.release(gtDetail(1))
          await settle()
          const snap = groupTasksStore.getGroupTasksSnapshot()
          expectEqual(snap.tasks.map((t) => t.id).join(','), '900', 'old list not restored')
          expectEqual(snap.detail.status, 'closed', 'old detail not restored')
        } finally {
          groupTasksStore.closeGroupTasks()
        }
      },
    )

    await check(
      'T28g',
      'group tasks: 403/404 clear everything; other errors keep the page and retry',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groupTasksStore } = await load(server)
        let mode = 'ok'
        useFakeFetch((req) => {
          if (req.url.includes('/tasks/'))
            return json(404, { success: false, code: 'RESOURCE_NOT_FOUND', message: 'x' })
          if (mode === 'forbidden') return forbidden()
          if (mode === 'boom') return json(500, { success: false })
          return gtPage([3, 2], 0, 1, 2)
        })
        try {
          groupTasksStore.openGroupTasks(7)
          await settle()
          mode = 'boom'
          groupTasksStore.reloadGroupTasks()
          await settle()
          const kept = groupTasksStore.getGroupTasksSnapshot()
          expectEqual(kept.status, 'error', 'status after 500')
          expectEqual(kept.errorCode, 'OTHER', 'code after 500')
          expectEqual(kept.tasks.length, 2, 'rows kept after 500')
          mode = 'ok'
          groupTasksStore.reloadGroupTasks()
          await settle()
          expectEqual(groupTasksStore.getGroupTasksSnapshot().status, 'ready', 'retry works')
          groupTasksStore.openTaskDetail(777)
          await settle()
          const missing = groupTasksStore.getGroupTasksSnapshot().detail
          expectEqual(missing.status, 'error', 'detail 404 status')
          expectEqual(missing.code, 'RESOURCE_NOT_FOUND', 'detail 404 code')
          mode = 'forbidden'
          groupTasksStore.reloadGroupTasks()
          await settle()
          const gone = groupTasksStore.getGroupTasksSnapshot()
          expectEqual(gone.errorCode, 'FORBIDDEN', 'forbidden code')
          expectEqual(gone.tasks.length, 0, 'no rows after 403')
          expectEqual(gone.detail.status, 'closed', 'no detail after 403')
        } finally {
          groupTasksStore.closeGroupTasks()
        }
      },
    )

    await check(
      'T28h',
      'group tasks: missing/null estimatedDurationMinutes or description is an invalid response (error + Retry); empty description, null deadline and no assignee stay valid',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groupTasksStore } = await load(server)
        const row = (extra = {}) => ({
          id: 5,
          title: 'T5',
          priority: 'HIGH',
          status: 'TODO',
          estimatedDurationMinutes: 30,
          deadline: null,
          assignee: null,
          ...extra,
        })
        const without = (field, base = row()) => {
          const copy = { ...base }
          delete copy[field]
          return copy
        }
        const page = (rows) =>
          json(200, {
            success: true,
            data: {
              content: rows,
              page: 0,
              size: 20,
              totalElements: rows.length,
              totalPages: 1,
              last: true,
            },
          })
        let listAnswer = () => page([row()])
        let detailAnswer = () => json(200, { success: true, data: row({ description: '' }) })
        useFakeFetch((req) => (req.url.includes('/tasks/') ? detailAnswer() : listAnswer()))
        try {
          // List: a missing or null duration makes the whole page invalid; Retry then works.
          for (const bad of [
            without('estimatedDurationMinutes'),
            row({ estimatedDurationMinutes: null }),
          ]) {
            listAnswer = () => page([row({ id: 4 }), bad])
            groupTasksStore.openGroupTasks(7)
            await settle()
            const failed = groupTasksStore.getGroupTasksSnapshot()
            expectEqual(failed.status, 'error', 'list status')
            expectEqual(failed.errorCode, 'OTHER', 'list error is retryable')
            expectEqual(failed.tasks.length, 0, 'no rows of an invalid page')
          }
          listAnswer = () => page([row()])
          groupTasksStore.reloadGroupTasks()
          await settle()
          const ok = groupTasksStore.getGroupTasksSnapshot()
          expectEqual(ok.status, 'ready', 'Retry loads the valid page')
          expectEqual(ok.tasks[0].deadline, null, 'deadline stays null')
          expectEqual(ok.tasks[0].assignee, null, 'assignee stays null')

          // Detail: missing/null description or duration is invalid; an empty description is valid.
          const full = row({ description: '' })
          for (const bad of [
            without('description', full),
            row({ description: null }),
            without('estimatedDurationMinutes', full),
            row({ description: 'x', estimatedDurationMinutes: null }),
          ]) {
            detailAnswer = () => json(200, { success: true, data: bad })
            groupTasksStore.openTaskDetail(5)
            await settle()
            const detail = groupTasksStore.getGroupTasksSnapshot().detail
            expectEqual(detail.status, 'error', 'detail status')
            expectEqual(detail.code, 'OTHER', 'detail error is retryable')
          }
          detailAnswer = () => json(200, { success: true, data: full })
          groupTasksStore.reloadTaskDetail()
          await settle()
          const detail = groupTasksStore.getGroupTasksSnapshot().detail
          expectEqual(detail.status, 'ready', 'Retry loads the valid detail')
          expectEqual(detail.task.description, '', 'empty description preserved')
          expectEqual(detail.task.deadline, null, 'detail deadline stays null')
          expectEqual(detail.task.assignee, null, 'detail assignee stays null')
        } finally {
          groupTasksStore.closeGroupTasks()
        }
      },
    )

    // ---------- T29: group invitations (WP-2a) ----------

    const invRow = (id, extra = {}) => ({
      id,
      viewerRole: 'LEADER',
      groupName: 'G',
      status: 'PENDING',
      groupId: 7,
      recipientEmail: `r${id}@x`,
      createdAt: '2026-12-02T01:00:00Z',
      ...extra,
    })
    const invPage = (rows, extra = {}) =>
      json(200, {
        success: true,
        data: {
          content: rows,
          page: 0,
          size: 20,
          totalElements: rows.length,
          totalPages: 1,
          last: true,
          ...extra,
        },
      })
    const invOne = (id, extra = {}, status = 200) =>
      json(status, { success: true, data: invRow(id, extra) })
    const invConflict = () =>
      json(409, { success: false, code: 'DATA_CONFLICT', message: 'Conflict' })
    const invNotFound = () =>
      json(404, { success: false, code: 'RESOURCE_NOT_FOUND', message: 'Not found' })
    const invBadInput = () => json(400, { success: false, code: 'INVALID_INPUT', message: 'Bad' })
    const invForbidden = () =>
      json(403, { success: false, code: 'FORBIDDEN', message: 'Forbidden' })
    const invGetCount = () => calls.filter((c) => c.method === 'GET').length
    const invPostCount = () => calls.filter((c) => c.method === 'POST').length

    await check(
      'T29a',
      'invitations: the four notification types link to the shared detail',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { notificationsApi } = await load(server)
        const ref = (id, referenceType = 'GROUP_INVITATION') => ({ referenceType, referenceId: id })
        for (const type of [
          'GROUP_INVITED',
          'GROUP_INVITE_ACCEPTED',
          'GROUP_INVITE_DECLINED',
          'GROUP_INVITE_REVOKED',
        ]) {
          expectEqual(
            notificationsApi.notificationLink(type, ref(42)),
            '/groups/invitations/42',
            type,
          )
          expectEqual(notificationsApi.notificationLink(type, ref(0)), null, `${type} id 0`)
          expectEqual(notificationsApi.notificationLink(type, ref(-3)), null, `${type} negative id`)
          expectEqual(
            notificationsApi.notificationLink(type, ref(1.5)),
            null,
            `${type} fractional id`,
          )
          expectEqual(
            notificationsApi.notificationLink(type, ref(42, 'TASK_ASSIGNMENT')),
            null,
            `${type} foreign reference`,
          )
          expectEqual(notificationsApi.notificationLink(type), null, `${type} without reference`)
          expectEqual(
            typeof notificationsApi.NOTIFICATION_LINK_LABEL[type],
            'string',
            `${type} label`,
          )
        }
        // Existing links are untouched.
        expectEqual(
          notificationsApi.notificationLink('TASK_ASSIGNED'),
          '/groups/inbox',
          'assignment',
        )
        expectEqual(
          notificationsApi.notificationLink('SCHEDULE_PROPOSAL_READY'),
          '/schedule',
          'schedule',
        )
      },
    )

    await check(
      'T29b',
      'invitations: LEADER list, invite sent once, busy, reload by GET',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { leaderInvitations: inv } = await load(server)
        const firstPost = deferred()
        let pending = [invRow(3)]
        let posts = 0
        useFakeFetch((req) => {
          if (req.method === 'POST') {
            posts += 1
            return firstPost.promise
          }
          return invPage(pending)
        })
        try {
          inv.openGroupInvitations(7)
          await settle()
          expectEqual(
            calls[0].url,
            '/api/v1/groups/7/invitations?status=PENDING&page=0&size=20',
            'list URL',
          )
          expectEqual(inv.getGroupInvitationsSnapshot().items.length, 1, 'rows')
          const first = inv.inviteByEmail('new@x')
          expectEqual((await inv.inviteByEmail('other@x')).status, 'busy', 'second invite')
          expectEqual(inv.getGroupInvitationsSnapshot().inviting, true, 'inviting')
          expectEqual(posts, 1, 'POSTs while in flight')
          expectEqual(calls.at(-1).url, '/api/v1/groups/7/invitations', 'POST URL')
          expectEqual(calls.at(-1).body, JSON.stringify({ email: 'new@x' }), 'POST body')
          pending = [invRow(4), invRow(3)]
          firstPost.release(invOne(4, {}, 201))
          expectEqual((await first).status, 'ok', 'first result')
          expectEqual(posts, 1, 'POSTs in total')
          const snap = inv.getGroupInvitationsSnapshot()
          expectEqual(snap.inviting, false, 'inviting after reload')
          expectEqual(JSON.stringify(snap.items.map((i) => i.id)), '[4,3]', 'list after reload')
        } finally {
          inv.closeGroupInvitations()
        }
      },
    )

    for (const [name, answer, reloads] of [
      ['409', invConflict, true],
      ['404', invNotFound, true],
      ['400', invBadInput, false],
    ]) {
      await check(
        'T29c',
        `invitations: invite ${name} ${reloads ? 'reloads by GET' : 'does not reload'}`,
        async () => {
          reset({ [KEY]: 'fake-a' })
          const { leaderInvitations: inv } = await load(server)
          useFakeFetch((req) => (req.method === 'POST' ? answer() : invPage([invRow(3)])))
          try {
            inv.openGroupInvitations(7)
            await settle()
            const before = invGetCount()
            const result = await inv.inviteByEmail('x@x')
            expectEqual(result.status, 'error', 'result')
            expectEqual(invGetCount() - before, reloads ? 1 : 0, 'reload GETs')
            expectEqual(invPostCount(), 1, 'POSTs')
            expectEqual(inv.getGroupInvitationsSnapshot().inviting, false, 'inviting released')
          } finally {
            inv.closeGroupInvitations()
          }
        },
      )
    }

    await check('T29d', 'invitations: revoke by id, once, busy; 409 reloads by GET', async () => {
      reset({ [KEY]: 'fake-a' })
      const { leaderInvitations: inv } = await load(server)
      const post = deferred()
      let posts = 0
      useFakeFetch((req) => {
        if (req.method === 'POST') {
          posts += 1
          return post.promise
        }
        return invPage([invRow(5), invRow(6)])
      })
      try {
        inv.openGroupInvitations(7)
        await settle()
        const first = inv.revokePending(5)
        expectEqual((await inv.revokePending(5)).status, 'busy', 'same id twice')
        expectEqual((await inv.revokePending(99)).status, 'busy', 'unknown id sends nothing')
        expectEqual(posts, 1, 'POSTs')
        expectEqual(calls.at(-1).url, '/api/v1/groups/7/invitations/5/revoke', 'revoke URL')
        expectEqual(JSON.stringify(inv.getGroupInvitationsSnapshot().busyIds), '[5]', 'busy ids')
        const gets = invGetCount()
        post.release(invConflict())
        expectEqual((await first).status, 'error', 'invConflict result')
        expectEqual(invGetCount() - gets, 1, 'reload GET')
        expectEqual(posts, 1, 'no second POST')
        expectEqual(inv.getGroupInvitationsSnapshot().busyIds.length, 0, 'busy released')
      } finally {
        inv.closeGroupInvitations()
      }
    })

    await check(
      'T29e',
      'invitations: 403 clears the list; late results of another account are dropped',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { leaderInvitations: inv, auth } = await load(server)
        const lateA = deferred()
        useFakeFetch((req) => (req.auth === 'Bearer fake-a' ? lateA.promise : invForbidden()))
        try {
          inv.openGroupInvitations(7)
          auth.setToken('fake-b')
          expectEqual(inv.getGroupInvitationsSnapshot().status, 'loading', 'status after switch')
          lateA.release(invPage([invRow(1)]))
          await settle()
          const snap = inv.getGroupInvitationsSnapshot()
          expectEqual(snap.status, 'forbidden', 'B is not the LEADER')
          expectEqual(snap.items.length, 0, 'nothing of A or of the group stays')
        } finally {
          inv.closeGroupInvitations()
        }
      },
    )

    await check('T29f', 'invitations: inbox GETs, paging, and an account switch', async () => {
      reset({ [KEY]: 'fake-a' })
      const { invitationInbox: inbox, auth } = await load(server)
      const lateA = deferred()
      useFakeFetch((req) =>
        req.auth === 'Bearer fake-a'
          ? lateA.promise
          : invPage([invRow(8, { viewerRole: 'RECIPIENT' })], {
              totalPages: 2,
              totalElements: 21,
            }),
      )
      try {
        inbox.openInvitationInbox()
        auth.setToken('fake-b')
        await settle()
        expectEqual(calls[0].url, '/api/v1/group-invitations?status=PENDING&page=0&size=20', 'URL')
        expectEqual(calls[0].auth, 'Bearer fake-a', 'first request was A')
        lateA.release(invPage([invRow(1)]))
        await settle()
        const snap = inbox.getInvitationInboxSnapshot()
        expectEqual(snap.status, 'ready', 'status')
        expectEqual(JSON.stringify(snap.items.map((i) => i.id)), '[8]', 'only the account B rows')
        inbox.goToInvitationPage(1)
        await settle()
        expectEqual(
          calls.at(-1).url,
          '/api/v1/group-invitations?status=PENDING&page=1&size=20',
          'page 2 URL',
        )
      } finally {
        inbox.closeInvitationInbox()
      }
    })

    await check(
      'T29g',
      'invitations: detail accept sent once, response replaces, busy',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { invitationDetail: detail } = await load(server)
        const post = deferred()
        let posts = 0
        useFakeFetch((req) => {
          if (req.method === 'POST') {
            posts += 1
            return post.promise
          }
          return invOne(9, { viewerRole: 'RECIPIENT', groupId: undefined })
        })
        try {
          detail.openInvitation(9)
          await settle()
          expectEqual(calls[0].url, '/api/v1/group-invitations/9', 'GET URL')
          const first = detail.acceptCurrent()
          expectEqual((await detail.acceptCurrent()).status, 'busy', 'accept twice')
          expectEqual((await detail.declineCurrent()).status, 'busy', 'decline while accepting')
          expectEqual(posts, 1, 'POSTs')
          expectEqual(calls.at(-1).url, '/api/v1/group-invitations/9/accept', 'accept URL')
          post.release(invOne(9, { viewerRole: 'RECIPIENT', status: 'ACCEPTED', groupId: 7 }))
          const result = await first
          expectEqual(result.status, 'ok', 'result')
          const snap = detail.getInvitationSnapshot()
          expectEqual(snap.invitation.status, 'ACCEPTED', 'status shown')
          expectEqual(snap.invitation.groupId, 7, 'groupId after acceptance')
          expectEqual(snap.busy, false, 'busy released')
          expectEqual((await detail.acceptCurrent()).status, 'ignored', 'terminal: nothing sent')
          expectEqual(posts, 1, 'still one POST')
        } finally {
          detail.closeInvitation()
        }
      },
    )

    for (const [name, answer] of [
      ['409', invConflict],
      ['404', invNotFound],
      ['500', () => json(500, { success: false })],
    ]) {
      await check(
        'T29h',
        `invitations: detail decline ${name} reloads by GET and never repeats the POST`,
        async () => {
          reset({ [KEY]: 'fake-a' })
          const { invitationDetail: detail } = await load(server)
          let stored = 'PENDING'
          useFakeFetch((req) =>
            req.method === 'POST'
              ? answer()
              : invOne(9, { viewerRole: 'RECIPIENT', status: stored }),
          )
          try {
            detail.openInvitation(9)
            await settle()
            stored = 'REVOKED'
            const gets = invGetCount()
            const result = await detail.declineCurrent()
            expectEqual(result.status, 'recovered', 'result')
            expectEqual(invPostCount(), 1, 'POSTs')
            expectEqual(invGetCount() - gets, 1, 'reload GET')
            const snap = detail.getInvitationSnapshot()
            expectEqual(snap.invitation.status, 'REVOKED', 'terminal state shown')
            expectEqual(snap.busy, false, 'busy released')
            expectEqual(
              (await detail.declineCurrent()).status,
              'ignored',
              'no action when terminal',
            )
            expectEqual(invPostCount(), 1, 'still one POST')
          } finally {
            detail.closeInvitation()
          }
        },
      )
    }

    await check(
      'T29i',
      'invitations: detail 404/403 shows nothing; 400 keeps the invitation',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { invitationDetail: detail } = await load(server)
        let get = () => invNotFound()
        useFakeFetch((req) => (req.method === 'POST' ? invBadInput() : get()))
        try {
          detail.openInvitation(9)
          await settle()
          let snap = detail.getInvitationSnapshot()
          expectEqual(snap.status, 'unavailable', '404 status')
          expectEqual(snap.invitation, null, 'no data on screen')
          detail.closeInvitation()
          get = () => invForbidden()
          detail.openInvitation(9)
          await settle()
          expectEqual(detail.getInvitationSnapshot().status, 'unavailable', '403 status')
          detail.closeInvitation()
          get = () => invOne(9, { viewerRole: 'RECIPIENT' })
          detail.openInvitation(9)
          await settle()
          const result = await detail.acceptCurrent()
          expectEqual(result.status, 'error', '400 result')
          snap = detail.getInvitationSnapshot()
          expectEqual(snap.invitation.status, 'PENDING', 'invitation unchanged')
          expectEqual(snap.busy, false, 'busy released')
        } finally {
          detail.closeInvitation()
        }
      },
    )

    await check(
      'T29j',
      'invitations: LEADER revoke needs the group id of the view; a late result after an account switch is dropped',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { invitationDetail: detail, auth } = await load(server)
        const post = deferred()
        let withGroup = false
        useFakeFetch((req) => {
          if (req.method === 'POST') return post.promise
          return req.auth === 'Bearer fake-a'
            ? invOne(9, withGroup ? {} : { groupId: undefined })
            : invNotFound()
        })
        try {
          detail.openInvitation(9)
          await settle()
          expectEqual((await detail.revokeCurrent()).status, 'ignored', 'no group id')
          expectEqual(invPostCount(), 0, 'POSTs without a group id')
          detail.closeInvitation()
          withGroup = true
          detail.openInvitation(9)
          await settle()
          const pending = detail.revokeCurrent()
          expectEqual(calls.at(-1).url, '/api/v1/groups/7/invitations/9/revoke', 'revoke URL')
          auth.setToken('fake-b')
          await settle()
          post.release(invOne(9, { status: 'REVOKED' }))
          expectEqual((await pending).status, 'stale', 'result after the switch')
          await settle()
          expectEqual(detail.getInvitationSnapshot().status, 'unavailable', 'B cannot see it')
          expectEqual(detail.getInvitationSnapshot().invitation, null, 'nothing of A stays')
        } finally {
          detail.closeInvitation()
        }
      },
    )

    // ---------- T30: assignment & session lifecycle (WP-3 + WP-4) ----------

    await check(
      'T30a',
      'lifecycle: reopen sends POST /assignments/{id}/reopen {reason, version} using taskVersion and handles STALE_VERSION',
      async () => {
        let lists = 0
        const m = await openLeader((req) => {
          if (isList(req)) {
            lists += 1
            return listBody({
              id: 5,
              assigneeUserId: 2,
              assignmentStatus: 'ACCEPTED',
              task: {
                taskId: 50,
                title: 'T',
                priority: 'HIGH',
                taskStatus: lists === 1 ? 'COMPLETED' : 'TODO',
                taskVersion: lists === 1 ? 4 : 5,
              },
            })
          }
          if (req.method === 'POST' && req.url === '/api/v1/assignments/5/reopen') {
            return lists === 1
              ? json(200, {
                  success: true,
                  data: {
                    id: 5,
                    assigneeUserId: 2,
                    assignmentStatus: 'ACCEPTED',
                    task: { taskId: 50, title: 'T', taskStatus: 'TODO', taskVersion: 5 },
                  },
                })
              : conflict('STALE_VERSION')
          }
        })
        try {
          expectEqual(
            (await m.assignments.reopenAssignment(5, '  ', 4)).status,
            'invalid',
            'blank reason rejected',
          )
          expectEqual(
            (await m.assignments.reopenAssignment(5, 'Cần làm lại', -1)).status,
            'invalid',
            'invalid version rejected',
          )
          const ok = await m.assignments.reopenAssignment(5, '  Cần bổ sung  ', 4)
          expectEqual(ok.status, 'ok', 'reopen ok')
          const post = calls.find((c) => c.url === '/api/v1/assignments/5/reopen')
          expectEqual(
            post.body,
            JSON.stringify({ reason: 'Cần bổ sung', version: 4 }),
            'reopen body uses taskVersion',
          )
          const stale = await m.assignments.reopenAssignment(5, 'Thử lại', 4)
          expectEqual(stale.status, 'error', 'stale status')
          expectEqual(stale.kind, 'stale-version', 'STALE_VERSION classified')
        } finally {
          closeAll(m)
        }
      },
    )

    await check(
      'T30b',
      'lifecycle: cancel sends POST /assignments/tasks/{taskId}/cancel {reason, version} and classifies 404 task-missing',
      async () => {
        let lists = 0
        const m = await openLeader((req) => {
          if (isList(req)) {
            lists += 1
            return lists === 1
              ? listBody({
                  id: 5,
                  assigneeUserId: 2,
                  assignmentStatus: 'REVOKED',
                  task: { taskId: 77, title: 'T', taskStatus: 'TODO', taskVersion: 2 },
                })
              : listBody()
          }
          if (req.method === 'POST' && req.url === '/api/v1/assignments/tasks/77/cancel') {
            return lists === 1
              ? json(200, {
                  success: true,
                  data: { taskId: 77, title: 'T', taskStatus: 'CANCELLED', taskVersion: 3 },
                })
              : notFound()
          }
        })
        try {
          const ok = await m.assignments.cancelTask(77, '  Không còn cần  ', 2)
          expectEqual(ok.status, 'ok', 'cancel ok')
          const post = calls.find((c) => c.url === '/api/v1/assignments/tasks/77/cancel')
          expectEqual(
            post.body,
            JSON.stringify({ reason: 'Không còn cần', version: 2 }),
            'cancel body uses taskVersion',
          )
          const gone = await m.assignments.cancelTask(77, 'Hủy lần nữa', 3)
          expectEqual(gone.status, 'error', 'cancel 404 status')
          expectEqual(gone.kind, 'task-missing', 'task-missing classified')
        } finally {
          closeAll(m)
        }
      },
    )

    await check(
      'T30h',
      'lifecycle (TGE-04): task reopen sends POST /assignments/tasks/{taskId}/reopen {reason, version} and classifies 409',
      async () => {
        let lists = 0
        const m = await openLeader((req) => {
          if (isList(req)) {
            lists += 1
            return lists === 1
              ? listBody({
                  id: 5,
                  assigneeUserId: 2,
                  assignmentStatus: 'REVOKED',
                  task: { taskId: 77, title: 'T', taskStatus: 'COMPLETED', taskVersion: 4 },
                })
              : listBody()
          }
          if (req.method === 'POST' && req.url === '/api/v1/assignments/tasks/77/reopen') {
            return lists === 1
              ? json(200, {
                  success: true,
                  data: { taskId: 77, title: 'T', taskStatus: 'TODO', taskVersion: 5 },
                })
              : json(409, { success: false, code: 'DATA_CONFLICT', message: 'Conflict' })
          }
        })
        try {
          expectEqual(
            (await m.assignments.reopenTask(77, '  ', 4)).status,
            'invalid',
            'blank reason rejected',
          )
          const ok = await m.assignments.reopenTask(77, '  Giao lại cho người khác  ', 4)
          expectEqual(ok.status, 'ok', 'task reopen ok')
          const post = calls.find((c) => c.url === '/api/v1/assignments/tasks/77/reopen')
          expectEqual(
            post.body,
            JSON.stringify({ reason: 'Giao lại cho người khác', version: 4 }),
            'task reopen body uses taskVersion',
          )
          const again = await m.assignments.reopenTask(77, 'Lần nữa', 5)
          expectEqual(again.status, 'error', 'second reopen status')
          expectEqual(again.kind, 'conflict', 'DATA_CONFLICT classified')
        } finally {
          closeAll(m)
        }
      },
    )

    await check(
      'T30c',
      'lifecycle: reassign sends POST /assignments with taskId (and remainingMinutes only when given) + helpers',
      async () => {
        const m = await openLeader((req) => {
          if (isCreate(req)) return createdBody(9)
        })
        try {
          const a = m.assignmentsApi
          expectEqual(
            a.canReopen({
              id: 5,
              assignmentStatus: 'ACCEPTED',
              task: { taskId: 10, taskStatus: 'COMPLETED', taskVersion: 1 },
            }),
            true,
            'canReopen ACCEPTED+COMPLETED',
          )
          expectEqual(
            a.canReopen({
              id: 5,
              assignmentStatus: 'ACCEPTED',
              task: { taskId: 10, taskStatus: 'TODO', taskVersion: 1 },
            }),
            false,
            'cannot reopen TODO',
          )
          expectEqual(
            a.canCancelTask({
              id: 5,
              assignmentStatus: 'PENDING',
              task: { taskId: 10, taskStatus: 'CANCELLED', taskVersion: 1 },
            }),
            false,
            'cannot cancel CANCELLED',
          )
          const rows = [
            {
              id: 5,
              assignmentStatus: 'DECLINED',
              task: { taskId: 10, taskStatus: 'TODO', taskVersion: 1 },
            },
            {
              id: 6,
              assignmentStatus: 'REVOKED',
              task: { taskId: 10, taskStatus: 'TODO', taskVersion: 1 },
            },
          ]
          expectEqual(a.canReassignTask(rows[0], rows), true, 'first row reassignable')
          expectEqual(a.canReassignTask(rows[1], rows), false, 'second row deduplicated')
          expectEqual(a.parseRemainingMinutes('0').ok, false, '0 remainingMinutes invalid')
          expectEqual(a.parseRemainingMinutes('45').ok, true, '45 remainingMinutes valid')

          const r1 = await m.assignments.reassignAssignment(3, 10)
          expectEqual(r1.status, 'created', 'reassign without remainingMinutes')
          await r1.listRefresh
          const p1 = calls.filter(isCreate)[0]
          expectEqual(p1.body, JSON.stringify({ assigneeUserId: 3, taskId: 10 }), 'body 1')

          const r2 = await m.assignments.reassignAssignment(4, 10, 45)
          expectEqual(r2.status, 'created', 'reassign with remainingMinutes')
          await r2.listRefresh
          const p2 = calls.filter(isCreate)[1]
          expectEqual(
            p2.body,
            JSON.stringify({ assigneeUserId: 4, taskId: 10, remainingMinutes: 45 }),
            'body 2',
          )
        } finally {
          closeAll(m)
        }
      },
    )

    await check(
      'T30d',
      'lifecycle: schedule completeSession uses CalendarSession.version (after reload too), refreshes on STALE_VERSION, reports DATA_CONFLICT',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        const gate = deferred()
        let calCalls = 0
        useFakeFetch((req) => {
          if (req.url.startsWith('/api/v1/calendar')) {
            calCalls += 1
            // Simulate updated CalendarSession contract carrying `version` across reloads:
            // call 1: v2 CONFIRMED, call 2 (after refresh): v4 CONFIRMED, call 3 (after complete): v5 COMPLETED,
            // plus a legacy/ineligible session 89 that also carries a version.
            const v88 = calCalls === 1 ? 2 : calCalls === 2 ? 4 : 5
            return json(200, {
              success: true,
              data: {
                timezone: 'Asia/Ho_Chi_Minh',
                fixedEvents: [],
                sessions: [
                  {
                    sessionId: 88,
                    taskId: 12,
                    taskTitle: 'Study',
                    startAt: '2026-12-07T09:00:00Z',
                    endAt: '2026-12-07T10:00:00Z',
                    status: calCalls >= 3 ? 'COMPLETED' : 'CONFIRMED',
                    version: v88,
                  },
                  {
                    sessionId: 89,
                    taskId: 13,
                    taskTitle: 'Legacy',
                    startAt: '2026-12-07T11:00:00Z',
                    endAt: '2026-12-07T12:00:00Z',
                    status: 'CONFIRMED',
                    version: 0,
                  },
                ],
              },
            })
          }
          if (req.method === 'POST' && req.url === '/api/v1/schedules/sessions/88/complete') {
            return gate.promise
          }
          if (req.method === 'POST' && req.url === '/api/v1/schedules/sessions/89/complete') {
            return conflict('DATA_CONFLICT')
          }
          return json(404, { success: false, code: 'RESOURCE_NOT_FOUND', message: 'x' })
        })

        let latestState = m.scheduleApi.INITIAL_SCHEDULE_STATE
        const controller = m.scheduleApi.createScheduleController((s) => {
          latestState = s
        })
        await controller.setRange(
          '2026-12-06T17:00:00.000Z',
          '2026-12-13T17:00:00.000Z',
          'Asia/Ho_Chi_Minh',
        )
        expectEqual(latestState.calendar.status, 'ready', 'initial calendar ready')
        expectEqual(latestState.calendar.sessions[0].version, 2, 'initial CalendarSession.version')

        // Full Calendar reload updates the session version in state.
        await controller.refresh()
        expectEqual(latestState.calendar.sessions[0].version, 4, 'reloaded CalendarSession.version')

        expectEqual(
          await controller.completeSession(88, -1),
          false,
          'negative session version rejected',
        )

        const pending = controller.completeSession(88, latestState.calendar.sessions[0].version)
        const post = calls.find((c) => c.url === '/api/v1/schedules/sessions/88/complete')
        expectEqual(post.body, JSON.stringify({ version: 4 }), 'reloaded session version sent')
        gate.release(
          json(200, {
            success: true,
            data: {
              sessionId: 88,
              taskId: 12,
              taskTitle: 'Study',
              startAt: '2026-12-07T09:00:00Z',
              endAt: '2026-12-07T10:00:00Z',
              status: 'COMPLETED',
              version: 5,
            },
          }),
        )
        expectEqual(await pending, true, 'complete ok')
        await settleMany()
        expectEqual(latestState.calendar.status, 'ready', 'calendar ready')
        expectEqual(latestState.calendar.sessions[0].status, 'COMPLETED', 'session completed')

        // DATA_CONFLICT for ineligible/legacy session (version 0 alone does not prove eligibility).
        const legacyOk = await controller.completeSession(
          89,
          latestState.calendar.sessions[1].version,
        )
        expectEqual(legacyOk, false, 'DATA_CONFLICT returns false')
        expectEqual(
          latestState.sessionError.includes('không đủ điều kiện'),
          true,
          'clear DATA_CONFLICT message',
        )

        // STALE_VERSION refreshes server state via GET /calendar.
        const staleGate = deferred()
        useFakeFetch((req) => {
          if (req.method === 'POST' && req.url === '/api/v1/schedules/sessions/88/complete') {
            return staleGate.promise
          }
          if (req.url.startsWith('/api/v1/calendar')) {
            return json(200, {
              success: true,
              data: {
                timezone: 'Asia/Ho_Chi_Minh',
                fixedEvents: [],
                sessions: [
                  {
                    sessionId: 88,
                    taskId: 12,
                    taskTitle: 'Study',
                    startAt: '2026-12-07T09:00:00Z',
                    endAt: '2026-12-07T10:00:00Z',
                    status: 'CONFIRMED',
                    version: 9,
                  },
                ],
              },
            })
          }
          return json(404, { success: false, code: 'RESOURCE_NOT_FOUND', message: 'x' })
        })
        const stalePending = controller.completeSession(88, 4)
        staleGate.release(conflict('STALE_VERSION'))
        expectEqual(await stalePending, false, 'STALE_VERSION returns false')
        await settleMany()
        expectEqual(
          calls.filter((c) => c.url.startsWith('/api/v1/calendar')).length,
          1,
          'STALE_VERSION refreshed calendar',
        )
        expectEqual(
          latestState.calendar.sessions[0].version,
          9,
          'fresh version after STALE_VERSION',
        )

        // Account switch drops late completeSession result.
        const gate2 = deferred()
        useFakeFetch((req) =>
          req.url === '/api/v1/schedules/sessions/88/complete'
            ? gate2.promise
            : json(200, { success: true, data: null }),
        )
        const pending2 = controller.completeSession(88, 9)
        store.set(KEY, 'fake-b')
        controller.syncWithStorage()
        gate2.release(conflict('STALE_VERSION'))
        expectEqual(await pending2, false, 'late completeSession dropped after account switch')
        expectEqual(latestState.sessionError, null, 'new account has no stale sessionError')
      },
    )

    await check(
      'T30e',
      'lifecycle: notificationLink adds TASK_REOPENED -> /groups/inbox and preserves existing invitation/proposal links',
      async () => {
        reset()
        const { notificationsApi } = await load(server)
        expectEqual(
          notificationsApi.notificationLink('TASK_REOPENED'),
          '/groups/inbox',
          'TASK_REOPENED',
        )
        expectEqual(
          notificationsApi.notificationLink('TASK_ASSIGNED'),
          '/groups/inbox',
          'TASK_ASSIGNED',
        )
        expectEqual(
          notificationsApi.notificationLink('SCHEDULE_PROPOSAL_READY'),
          '/schedule',
          'SCHEDULE_PROPOSAL_READY',
        )
        expectEqual(
          notificationsApi.notificationLink('GROUP_INVITED', {
            referenceType: 'GROUP_INVITATION',
            referenceId: 15,
          }),
          '/groups/invitations/15',
          'GROUP_INVITED preserved',
        )
        expectEqual(
          notificationsApi.notificationLink('TASK_CANCELLED'),
          null,
          'TASK_CANCELLED has no unsafe group link without groupId',
        )
      },
    )

    await check(
      'T30f',
      'lifecycle: TASK_COMPLETED resolves GET /assignments/{id} to /groups/{groupId}?taskId={taskId} and handles 403/404/account switch',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { notificationsApi, auth } = await load(server)
        expectEqual(
          notificationsApi.completedTaskReferenceId({
            type: 'TASK_COMPLETED',
            referenceType: 'TASK_ASSIGNMENT',
            referenceId: 42,
          }),
          42,
          'valid TASK_COMPLETED reference',
        )
        expectEqual(
          notificationsApi.completedTaskReferenceId({
            type: 'TASK_COMPLETED',
            referenceType: 'GROUP_INVITATION',
            referenceId: 42,
          }),
          null,
          'wrong referenceType ignored',
        )
        expectEqual(
          notificationsApi.completedTaskReferenceId({
            type: 'TASK_CANCELLED',
            referenceType: 'TASK_ASSIGNMENT',
            referenceId: 42,
          }),
          null,
          'other type ignored',
        )

        useFakeFetch((req) => {
          if (req.method === 'GET' && req.url === '/api/v1/assignments/42') {
            return json(200, { success: true, data: { groupId: 7, taskId: 55 } })
          }
          if (req.method === 'GET' && req.url === '/api/v1/assignments/43') {
            return forbidden()
          }
          if (req.method === 'GET' && req.url === '/api/v1/assignments/44') {
            return notFound()
          }
          return json(200, { success: true, data: {} })
        })

        const ok = await notificationsApi.resolveCompletedTaskDestination(42)
        expectEqual(ok.status, 'ok', 'ok status')
        expectEqual(ok.url, '/groups/7?taskId=55', 'exact Group Task detail URL')
        expectEqual(calls[0].auth, 'Bearer fake-a', 'Authorization header sent')

        const denied = await notificationsApi.resolveCompletedTaskDestination(43)
        expectEqual(denied.status, 'error', '403 status')
        expectEqual(denied.kind, 'forbidden', '403 kind')

        const missing = await notificationsApi.resolveCompletedTaskDestination(44)
        expectEqual(missing.status, 'error', '404 status')
        expectEqual(missing.kind, 'not-found', '404 kind')

        const invalid = await notificationsApi.resolveCompletedTaskDestination(45)
        expectEqual(invalid.status, 'error', 'invalid payload status')
        expectEqual(invalid.kind, 'invalid', 'invalid payload kind')

        // Account switch while destination lookup is in flight drops result as stale.
        const gate = deferred()
        useFakeFetch(() => gate.promise)
        const pending = notificationsApi.resolveCompletedTaskDestination(42)
        auth.setToken('fake-b')
        gate.release(json(200, { success: true, data: { groupId: 7, taskId: 55 } }))
        expectEqual((await pending).status, 'stale', 'dropped on account switch')
      },
    )

    await check(
      'T30g',
      'lifecycle: early session completion prompts without sending, cancel sends 0 requests, confirm sends 1 request with version and refreshes Calendar keeping planned times',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        let calCalls = 0
        const plannedStart = '2026-12-07T09:00:00Z'
        const plannedEnd = '2026-12-07T10:00:00Z'
        useFakeFetch((req) => {
          if (req.url.startsWith('/api/v1/calendar')) {
            calCalls += 1
            return json(200, {
              success: true,
              data: {
                timezone: 'Asia/Ho_Chi_Minh',
                fixedEvents: [],
                sessions: [
                  {
                    sessionId: 88,
                    taskId: 12,
                    taskTitle: 'Study early',
                    startAt: plannedStart,
                    endAt: plannedEnd,
                    status: calCalls >= 2 ? 'COMPLETED' : 'CONFIRMED',
                    version: calCalls >= 2 ? 4 : 3,
                  },
                ],
              },
            })
          }
          if (req.method === 'POST' && req.url === '/api/v1/schedules/sessions/88/complete') {
            return json(200, {
              success: true,
              data: {
                sessionId: 88,
                taskId: 12,
                taskTitle: 'Study early',
                startAt: plannedStart,
                endAt: plannedEnd,
                status: 'COMPLETED',
                version: 4,
              },
            })
          }
          return json(404, { success: false, code: 'RESOURCE_NOT_FOUND', message: 'x' })
        })

        let latestState = m.scheduleApi.INITIAL_SCHEDULE_STATE
        const controller = m.scheduleApi.createScheduleController((s) => {
          latestState = s
        })
        await controller.setRange(
          '2026-12-06T17:00:00.000Z',
          '2026-12-13T17:00:00.000Z',
          'Asia/Ho_Chi_Minh',
        )

        // Action is exposed before planned end (no time guard hides it).
        const items = m.calendarTime.buildItems([], latestState.calendar.sessions)
        expectEqual(items[0].completable?.sessionId, 88, 'completable exposed before planned end')
        expectEqual(items[0].completable?.version, 3, 'completable keeps session version')
        expectEqual(
          m.calendarTime.isBeforePlannedEnd(plannedEnd, Date.parse('2026-12-07T09:30:00Z')),
          true,
          'before planned end',
        )
        expectEqual(
          m.calendarTime.isBeforePlannedEnd(plannedEnd, Date.parse('2026-12-07T10:00:00Z')),
          false,
          'at planned end',
        )

        const sentBeforePrompt = calls.length
        // Before planned end: opens confirmation prompt and sends 0 requests.
        await controller.requestCompleteSession(
          items[0].completable,
          Date.parse('2026-12-07T09:30:00Z'),
        )
        expectEqual(latestState.earlyCompletePrompt?.sessionId, 88, 'earlyCompletePrompt opened')
        expectEqual(calls.length, sentBeforePrompt, 'no request sent when prompt opens')

        // Cancel clears prompt and sends 0 requests.
        controller.cancelEarlyComplete()
        expectEqual(latestState.earlyCompletePrompt, null, 'prompt closed on cancel')
        expectEqual(calls.length, sentBeforePrompt, 'no request sent on cancel')

        // Account switch while prompt is open clears prompt.
        await controller.requestCompleteSession(
          items[0].completable,
          Date.parse('2026-12-07T09:30:00Z'),
        )
        expectEqual(latestState.earlyCompletePrompt?.sessionId, 88, 'prompt reopened')
        store.set(KEY, 'fake-b')
        controller.syncWithStorage()
        expectEqual(latestState.earlyCompletePrompt, null, 'prompt cleared on account switch')

        // Switch back to fake-a and confirm early completion: sends 1 POST with {version} and refreshes Calendar.
        store.set(KEY, 'fake-a')
        controller.syncWithStorage()
        calCalls = 0
        await controller.setRange(
          '2026-12-06T17:00:00.000Z',
          '2026-12-13T17:00:00.000Z',
          'Asia/Ho_Chi_Minh',
        )
        const beforeConfirmCalls = calls.length
        const target = m.calendarTime.buildItems([], latestState.calendar.sessions)[0].completable
        await controller.requestCompleteSession(target, Date.parse('2026-12-07T09:30:00Z'))
        expectEqual(await controller.confirmEarlyComplete(), true, 'confirmEarlyComplete ok')
        await settleMany()
        expectEqual(latestState.earlyCompletePrompt, null, 'prompt cleared after confirm')
        const posts = calls
          .slice(beforeConfirmCalls)
          .filter((c) => c.method === 'POST' && c.url === '/api/v1/schedules/sessions/88/complete')
        expectEqual(posts.length, 1, 'exactly one complete POST sent')
        expectEqual(posts[0].body, JSON.stringify({ version: 3 }), 'sends session version')
        const calRefreshes = calls
          .slice(beforeConfirmCalls)
          .filter((c) => c.method === 'GET' && c.url.startsWith('/api/v1/calendar'))
        expectEqual(calRefreshes.length, 1, 'Calendar refreshed from server')
        const completed = latestState.calendar.sessions[0]
        expectEqual(completed.status, 'COMPLETED', 'status is COMPLETED')
        expectEqual(completed.startAt, plannedStart, 'planned startAt kept')
        expectEqual(completed.endAt, plannedEnd, 'planned endAt kept')

        // After planned end: completes directly with 1 POST and no prompt.
        calCalls = 1
        const afterEndTarget = {
          sessionId: 88,
          version: 4,
          title: 'Study early',
          endAt: plannedEnd,
        }
        const beforeDirectCalls = calls.length
        expectEqual(
          await controller.requestCompleteSession(
            afterEndTarget,
            Date.parse('2026-12-07T10:05:00Z'),
          ),
          true,
          'after planned end completes directly',
        )
        expectEqual(latestState.earlyCompletePrompt, null, 'no prompt after planned end')
        expectEqual(
          calls
            .slice(beforeDirectCalls)
            .filter(
              (c) => c.method === 'POST' && c.url === '/api/v1/schedules/sessions/88/complete',
            ).length,
          1,
          'one direct POST after planned end',
        )
      },
    )

    // ---------- T31: WP-5 frontend (accept taskVersion, reassign bounds, links/OTHER, members, conflicts) ----------

    await check(
      'T31a',
      'WP-5 accept: requires viewed GroupTaskDetail, submits its taskVersion, reloads detail on 409 STALE_VERSION without auto-retry, and clears viewed state on change',
      async () => {
        let currentVersion = 2
        let gets = 0
        let detailGets = 0
        const m = await openInboxAs((req) => {
          if (isInbox(req)) {
            gets += 1
            return listBody(inboxItem(5, currentVersion), {
              id: 6,
              assigneeUserId: 1,
              assignmentStatus: 'PENDING',
              task: {
                taskId: 106,
                groupId: 7,
                title: 'NoVer',
                priority: 'LOW',
                taskStatus: 'TODO',
              },
            })
          }
          const match = isTaskDetailGet(req)
          if (match) {
            detailGets += 1
            const taskId = Number(match[2])
            if (taskId === 106) {
              return json(200, {
                success: true,
                data: {
                  id: 106,
                  title: 'NoVer',
                  description: 'Task without version',
                  priority: 'LOW',
                  status: 'TODO',
                  estimatedDurationMinutes: 30,
                  category: 'WORK',
                },
              })
            }
            return taskDetailBody(7, taskId, currentVersion, `Task v${currentVersion}`)
          }
          if (isAccept(req, 5)) {
            const parsed = JSON.parse(req.body ?? '{}')
            if (parsed.taskVersion !== currentVersion) {
              return conflict('STALE_VERSION')
            }
            return answered(5, 'ACCEPTED')
          }
        })
        try {
          // Accepting before full detail is opened/loaded is blocked (0 POSTs).
          expectEqual(
            (await m.inbox.acceptInboxAssignment(5)).status,
            'detail-required',
            'accept blocked until full detail is shown',
          )
          expectEqual(postCount(), 0, 'no POST before detail')

          // Even after loading detail for item 6 without taskVersion, Accept stays blocked.
          expectEqual(await m.inbox.openPendingDetail(6), true, 'detail without taskVersion loads')
          expectEqual(
            (await m.inbox.acceptInboxAssignment(6)).status,
            'detail-required',
            'missing version blocked',
          )
          expectEqual(postCount(), 0, 'no POST without taskVersion')

          // Assignee opens full detail for item 5 -> loads v2 via GET /groups/7/tasks/105.
          expectEqual(await m.inbox.openPendingDetail(5), true, 'detail v2 loaded')
          expectEqual(
            m.inbox.getInboxSnapshot().viewedTasks[5]?.taskVersion,
            2,
            'viewed v2 recorded from detail',
          )

          // Leader updates task to v3 before assignee accepts v2 -> 409 STALE_VERSION.
          currentVersion = 3
          const stale = await m.inbox.acceptInboxAssignment(5)
          expectEqual(stale.status, 'recovered', 'recovered on STALE_VERSION')
          expectEqual(stale.outcome, 'pending', 'still pending after reload')
          expectEqual(stale.staleVersion, true, 'flagged as staleVersion')
          expectEqual(stale.detailRefreshed, true, 'reloaded revised detail after STALE_VERSION')
          expectEqual(postCount(), 1, 'never auto-retries accept')
          expectEqual(gets, 2, 'reloaded inbox via GET')
          expectEqual(detailGets, 3, 'detail fetched for 106, initial 105 v2, revised 105 v3')
          expectEqual(
            calls.find((c) => c.method === 'POST').body,
            JSON.stringify({ taskVersion: 2 }),
            'sent displayed detail version 2',
          )
          const snapAfterStale = m.inbox.getInboxSnapshot()
          expectEqual(snapAfterStale.detail.status, 'ready', 'revised detail is shown')
          expectEqual(
            snapAfterStale.detail.status === 'ready' ? snapAfterStale.detail.task.taskVersion : -1,
            3,
            'revised detail shows v3',
          )

          // Fresh deliberate decision with the refreshed detail version succeeds.
          const fresh = await m.inbox.acceptInboxAssignment(5)
          expectEqual(fresh.status, 'ok', 'fresh accept succeeds')
          expectEqual(postCount(), 2, 'second POST only after user action')
          expectEqual(
            calls.filter((c) => c.method === 'POST')[1].body,
            JSON.stringify({ taskVersion: 3 }),
            'sent refreshed detail version 3',
          )
        } finally {
          m.inbox.closeInbox()
        }

        // Viewed state clears when list refreshes with a newer taskVersion or on account switch.
        let listVer = 2
        const m2 = await openInboxAs((req) => {
          if (isInbox(req) && req.auth === 'Bearer fake-a') return listBody(inboxItem(5, listVer))
          if (isInbox(req) && req.auth === 'Bearer fake-b') return listBody(inboxItem(8, 1, 9))
          const match = isTaskDetailGet(req)
          if (match) return taskDetailBody(Number(match[1]), Number(match[2]), listVer)
        })
        try {
          expectEqual(
            await m2.inbox.openPendingDetail(5),
            true,
            'open detail before version change',
          )
          expectEqual(m2.inbox.getInboxSnapshot().viewedTasks[5]?.taskVersion, 2, 'viewed v2')
          listVer = 4
          expectEqual(await m2.inbox.refreshInbox(), 'ok', 'refresh detects version change')
          expectEqual(
            m2.inbox.getInboxSnapshot().viewedTasks[5],
            undefined,
            'viewed state cleared when assignment taskVersion changed',
          )
          expectEqual(
            m2.inbox.getInboxSnapshot().detail.status,
            'closed',
            'open stale detail closed on version change',
          )
          expectEqual(
            (await m2.inbox.acceptInboxAssignment(5)).status,
            'detail-required',
            'must re-view revised version before accept',
          )

          expectEqual(await m2.inbox.openPendingDetail(5), true, 're-view v4 before account switch')
          m2.auth.setToken('fake-b')
          await settleMany()
          expectEqual(
            Object.keys(m2.inbox.getInboxSnapshot().viewedTasks).length,
            0,
            'viewed state cleared on account switch',
          )
          expectEqual(
            m2.inbox.getInboxSnapshot().detail.status,
            'closed',
            'detail closed on account switch',
          )
        } finally {
          m2.inbox.closeInbox()
        }
      },
    )

    await check(
      'T31b',
      'WP-5 reassign: bounds enforced when required, remainingMinutes omitted when not required',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        useFakeFetch((req) => {
          if (req.url === '/api/v1/groups/7') {
            return groupWith('G', [
              [1, 'LEADER'],
              [2, 'MEMBER'],
            ])
          }
          if (req.url === '/api/v1/assignments?groupId=7') {
            return listBody(assignment(5, 'REVOKED'))
          }
          if (req.url === '/api/v1/groups/7/tasks/55') {
            return json(200, {
              success: true,
              data: {
                id: 55,
                title: 'T55',
                description: 'Desc',
                priority: 'HIGH',
                status: 'TODO',
                estimatedDurationMinutes: 120,
                taskVersion: 4,
                category: 'PROJECT',
                referenceLinks: [],
                reassign: {
                  required: true,
                  remainingMinutesMin: 15,
                  remainingMinutesMax: 90,
                },
              },
            })
          }
          if (req.method === 'POST' && req.url === '/api/v1/assignments') {
            return createdBody(9)
          }
          return serverError()
        })
        try {
          const detail = await m.groupTasksApi.getGroupTask(7, 55)
          expectEqual(detail.reassign?.required, true, 'reassign required')
          expectEqual(detail.reassign?.remainingMinutesMin, 15, 'min bound')
          expectEqual(detail.reassign?.remainingMinutesMax, 90, 'max bound')

          const bounds = {
            min: detail.reassign.remainingMinutesMin,
            max: detail.reassign.remainingMinutesMax,
          }
          expectEqual(
            m.assignmentsApi.parseRemainingMinutes('14', bounds).ok,
            false,
            'below min rejected',
          )
          expectEqual(
            m.assignmentsApi.parseRemainingMinutes('91', bounds).ok,
            false,
            'above max rejected',
          )
          expectEqual(
            m.assignmentsApi.parseRemainingMinutes('15', bounds).value,
            15,
            'min accepted',
          )
          expectEqual(
            m.assignmentsApi.parseRemainingMinutes('90', bounds).value,
            90,
            'max accepted',
          )

          m.groups.openGroup(7)
          m.assignments.openAssignments(7, 1)
          await settleMany()

          // Without remainingMinutes: field omitted from JSON body.
          const omitted = await m.assignments.reassignAssignment(2, 55)
          expectEqual(omitted.status, 'created', 'reassign without remainingMinutes')
          await settleMany()
          const firstBody = JSON.parse(calls.filter((c) => c.method === 'POST')[0].body)
          expectEqual('remainingMinutes' in firstBody, false, 'remainingMinutes omitted')
          expectEqual(firstBody.taskId, 55, 'taskId')
          expectEqual(firstBody.assigneeUserId, 2, 'assigneeUserId')

          // With remainingMinutes: field sent verbatim.
          const withRemaining = await m.assignments.reassignAssignment(2, 55, 45)
          expectEqual(withRemaining.status, 'created', 'reassign with remainingMinutes')
          await settleMany()
          const secondBody = JSON.parse(calls.filter((c) => c.method === 'POST')[1].body)
          expectEqual(secondBody.remainingMinutes, 45, 'remainingMinutes sent')
        } finally {
          closeAll(m)
        }
      },
    )

    await check(
      'T31c',
      'WP-5 content & edit: custom category OTHER, link limits/serialization, PUT taskVersion & STALE_VERSION compare',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)

        // Legacy unlabeled OTHER displays "Khác"; standard category clears custom label.
        expectEqual(m.groupTaskContent.formatTaskCategory('OTHER', null), 'Khác', 'legacy OTHER')
        expectEqual(
          m.groupTaskContent.formatTaskCategory('OTHER', '  Nghiên cứu  '),
          'Nghiên cứu',
          'custom OTHER label',
        )
        const stdCat = m.groupTaskContent.normalizeCategorySelection('WORK', 'Old custom')
        expectEqual(stdCat.ok, true, 'standard category valid')
        expectEqual(stdCat.categoryOtherLabel, null, 'custom label cleared for standard category')
        expectEqual(
          m.groupTaskContent.normalizeCategorySelection('OTHER', 'x'.repeat(81)).ok,
          false,
          'OTHER label > 80 chars rejected',
        )

        // Create payload serialization with description, OTHER label and ordered links.
        const tooLongDesc = 'a'.repeat(5001)
        expectEqual(
          m.assignmentsApi.buildNewTask(
            {
              title: 'Task',
              description: tooLongDesc,
              priority: 'HIGH',
              category: 'WORK',
              duration: '30',
              deadline: '',
            },
            7,
          ).ok,
          false,
          'description > 5000 rejected',
        )
        const elevenLinks = Array.from({ length: 11 }, (_, i) => ({
          url: `https://example.com/${i}`,
          label: '',
        }))
        expectEqual(
          m.assignmentsApi.buildNewTask(
            {
              title: 'Task',
              priority: 'HIGH',
              category: 'WORK',
              duration: '30',
              deadline: '',
              referenceLinks: elevenLinks,
            },
            7,
          ).ok,
          false,
          '> 10 links rejected',
        )
        expectEqual(
          m.assignmentsApi.buildNewTask(
            {
              title: 'Task',
              priority: 'HIGH',
              category: 'WORK',
              duration: '30',
              deadline: '',
              referenceLinks: [{ url: 'javascript:alert(1)', label: 'bad' }],
            },
            7,
          ).ok,
          false,
          'javascript: URL rejected',
        )
        const builtCreate = m.assignmentsApi.buildNewTask(
          {
            title: '  Task WP5 ',
            description: '  Chi tiết\r\ndòng 2  ',
            priority: 'URGENT',
            category: 'OTHER',
            categoryOtherLabel: '  Thiết kế hệ thống  ',
            duration: '60',
            deadline: '',
            referenceLinks: [
              { url: ' https://example.com/a ', label: '  Tài liệu A ' },
              { url: 'http://localhost:8080/b', label: '' },
            ],
          },
          7,
        )
        expectEqual(builtCreate.ok, true, 'valid create with links and OTHER label')
        expectEqual(builtCreate.task.category, 'OTHER', 'category OTHER')
        expectEqual(builtCreate.task.categoryOtherLabel, 'Thiết kế hệ thống', 'trimmed OTHER label')
        expectEqual(builtCreate.task.description, 'Chi tiết\ndòng 2', 'normalized description')
        expectEqual(
          JSON.stringify(builtCreate.task.referenceLinks),
          JSON.stringify([
            { url: 'https://example.com/a', label: 'Tài liệu A' },
            { url: 'http://localhost:8080/b' },
          ]),
          'ordered links serialized',
        )

        // Update payload + store STALE_VERSION handling.
        const builtUpdate = m.groupTaskContent.buildGroupTaskUpdate(
          {
            title: 'Updated',
            description: 'New desc',
            priority: 'HIGH',
            category: 'STUDY',
            categoryOtherLabel: 'should clear',
            duration: '45',
            deadline: '',
            referenceLinks: [{ url: 'https://example.com/spec', label: 'Spec' }],
          },
          { taskVersion: 2, description: 'Old', category: 'OTHER', categoryOtherLabel: 'Old' },
          () => null,
        )
        expectEqual(builtUpdate.ok, true, 'valid update payload')
        expectEqual(builtUpdate.payload.taskVersion, 2, 'taskVersion sent')
        expectEqual(builtUpdate.payload.deadline, null, 'explicit null deadline')
        expectEqual('deadline' in builtUpdate.payload, true, 'deadline key present')
        expectEqual(builtUpdate.payload.categoryOtherLabel, null, 'custom label cleared on STUDY')

        let serverVersion = 3
        useFakeFetch((req) => {
          if (req.url.startsWith('/api/v1/groups/7/tasks?')) return gtPage([55], 0, 1, 1)
          if (req.method === 'GET' && req.url === '/api/v1/groups/7/tasks/55') {
            return json(200, {
              success: true,
              data: {
                ...gtTask(55),
                description: 'Server text',
                taskVersion: serverVersion,
                category: 'OTHER',
                categoryOtherLabel: null,
                referenceLinks: [],
              },
            })
          }
          if (req.method === 'PUT' && req.url === '/api/v1/groups/7/tasks/55') {
            const body = JSON.parse(req.body)
            if (body.taskVersion !== serverVersion) return conflict('STALE_VERSION')
            serverVersion += 1
            return json(200, {
              success: true,
              data: {
                ...gtTask(55, { title: body.title }),
                description: body.description,
                taskVersion: serverVersion,
                category: body.category,
                categoryOtherLabel: body.categoryOtherLabel,
                referenceLinks: body.referenceLinks,
              },
            })
          }
          return serverError()
        })
        try {
          m.groupTasksStore.openGroupTasks(7)
          m.groupTasksStore.openTaskDetail(55)
          await settleMany()
          const staleSave = await m.groupTasksStore.saveTaskDetail(55, builtUpdate.payload)
          expectEqual(staleSave.status, 'stale-version', '409 STALE_VERSION reported')
          expectEqual(
            m.groupTasksStore.getGroupTasksSnapshot().detail.task.taskVersion,
            3,
            'open detail preserved until explicit reload',
          )
          const latest = await m.groupTasksStore.fetchLatestTaskDetail(55)
          expectEqual(latest?.taskVersion, 3, 'fetchLatestTaskDetail returns fresh version')
          const okSave = await m.groupTasksStore.saveTaskDetail(55, {
            ...builtUpdate.payload,
            taskVersion: 3,
          })
          expectEqual(okSave.status, 'ok', 'save succeeds with fresh taskVersion')
          expectEqual(okSave.task?.taskVersion, 4, 'new version after PUT')
        } finally {
          m.groupTasksStore.closeGroupTasks()
        }
      },
    )

    await check(
      'T31d',
      'WP-5 recipient selection: name/partial email filter and paginated member collection beyond page 0',
      async () => {
        reset()
        const m = await load(server)
        const page0 = {
          content: [
            {
              userId: 1,
              fullName: 'Nguyen Van A',
              email: 'a.nguyen@planwise.dev',
              status: 'ACTIVE',
            },
            { userId: 2, fullName: 'Tran Thi B', email: 'b.tran@planwise.dev', status: 'INACTIVE' },
          ],
          page: 0,
          size: 2,
          totalElements: 4,
          totalPages: 2,
          last: false,
        }
        const page1 = {
          content: [
            { userId: 3, fullName: 'Le Minh C', email: 'minhc@example.org', status: 'ACTIVE' },
            {
              userId: 1,
              fullName: 'Nguyen Van A',
              email: 'a.nguyen@planwise.dev',
              status: 'ACTIVE',
            },
          ],
          page: 1,
          size: 2,
          totalElements: 4,
          totalPages: 2,
          last: true,
        }
        const all = await m.assignmentsApi.loadAllAssignableMembers(async (p) =>
          p === 0 ? page0 : page1,
        )
        expectEqual(
          all.map((u) => u.userId).join(','),
          '1,3',
          'includes page 1 active member, skips inactive & duplicates',
        )
        expectEqual(
          m.assignmentsApi
            .filterAssignableMembers(all, 'minhc@ex')
            .map((u) => u.userId)
            .join(','),
          '3',
          'matches partial email',
        )
        expectEqual(
          m.assignmentsApi
            .filterAssignableMembers(all, 'nguyen van')
            .map((u) => u.userId)
            .join(','),
          '1',
          'matches display name',
        )
      },
    )

    await check(
      'T31e',
      'WP-5 notifications: TASK_UPDATED routes to inbox with assignmentId without Leader lookup; SCHEDULE_CONFLICT resolves with 403/404/RESOLVED and account isolation',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        expectEqual(
          m.notificationsApi.notificationLink('TASK_UPDATED', {
            referenceType: 'TASK_ASSIGNMENT',
            referenceId: 42,
          }),
          '/groups/inbox?assignmentId=42',
          'TASK_UPDATED routes to assignee inbox with assignmentId',
        )
        expectEqual(
          m.notificationsApi.completedTaskReferenceId({
            type: 'TASK_UPDATED',
            referenceType: 'TASK_ASSIGNMENT',
            referenceId: 42,
          }),
          null,
          'TASK_UPDATED never uses Leader-only completed destination lookup',
        )
        expectEqual(
          m.notificationsApi.scheduleConflictReferenceId({
            type: 'SCHEDULE_CONFLICT',
            referenceType: 'SCHEDULE_CONFLICT',
            referenceId: 88,
          }),
          88,
          'SCHEDULE_CONFLICT reference id extracted',
        )

        useFakeFetch((req) => {
          if (req.url === '/api/v1/schedules/conflicts/88') {
            return json(200, {
              success: true,
              data: {
                id: 88,
                status: 'RESOLVED',
                reasonCode: 'DEADLINE_EXCEEDED',
                cause: 'TASK_UPDATE',
                sessionId: 12,
                taskId: 55,
                taskTitle: 'Task 55',
                sessionStartAt: '2026-12-08T02:00:00Z',
                sessionEndAt: '2026-12-08T03:00:00Z',
                sessionStatus: 'CANCELLED',
                detectedAt: '2026-12-02T01:00:00Z',
                resolvedAt: '2026-12-02T02:00:00Z',
              },
            })
          }
          if (req.url === '/api/v1/schedules/conflicts/89') return forbidden()
          if (req.url === '/api/v1/schedules/conflicts/90') return notFound()
          return serverError()
        })
        const resolved = await m.notificationsApi.resolveScheduleConflict(88)
        expectEqual(resolved.status, 'ok', 'conflict lookup ok')
        expectEqual(resolved.conflict.status, 'RESOLVED', 'RESOLVED status preserved')
        expectEqual(resolved.conflict.taskTitle, 'Task 55', 'taskTitle')
        expectEqual(calls[0].url, '/api/v1/schedules/conflicts/88', 'conflict GET URL')

        const denied = await m.notificationsApi.resolveScheduleConflict(89)
        expectEqual(denied.status, 'error', '403 status')
        expectEqual(denied.kind, 'forbidden', '403 kind')

        const missing = await m.notificationsApi.resolveScheduleConflict(90)
        expectEqual(missing.status, 'error', '404 status')
        expectEqual(missing.kind, 'not-found', '404 kind')

        // Account switch while lookup is in flight drops late result as stale.
        const gate = deferred()
        useFakeFetch(() => gate.promise)
        const inflight = m.notificationsApi.resolveScheduleConflict(88)
        m.auth.setToken('fake-b')
        gate.release(
          json(200, {
            success: true,
            data: {
              id: 88,
              status: 'ACTIVE',
              reasonCode: 'FIXED_EVENT_OVERLAP',
              cause: 'FIXED_EVENT',
              sessionId: 12,
              taskId: 55,
            },
          }),
        )
        expectEqual((await inflight).status, 'stale', 'late conflict dropped on account switch')
      },
    )

    await check(
      'T31f',
      'WP-5 calendar conflicts: CalendarResponse.conflicts exposed, cleared on account switch, and kept active after marking notification read',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        useFakeFetch((req) => {
          if (req.url.startsWith('/api/v1/calendar')) {
            return json(200, {
              success: true,
              data: {
                timezone: 'Asia/Ho_Chi_Minh',
                fixedEvents: [],
                sessions: [
                  {
                    sessionId: 88,
                    taskId: 12,
                    taskTitle: 'Conflicted Task',
                    startAt: '2026-12-07T09:00:00Z',
                    endAt: '2026-12-07T10:00:00Z',
                    status: 'CONFIRMED',
                    version: 1,
                  },
                ],
                conflicts: [
                  {
                    conflictId: 501,
                    sessionId: 88,
                    taskId: 12,
                    reasonCode: 'FIXED_EVENT_OVERLAP',
                    cause: 'FIXED_EVENT',
                    detectedAt: '2026-12-02T01:00:00Z',
                  },
                ],
              },
            })
          }
          if (req.url === '/api/v1/notifications/unread-count')
            return json(200, { success: true, data: { count: 1 } })
          if (req.url.startsWith('/api/v1/notifications?')) {
            return json(200, {
              success: true,
              data: {
                content: [
                  {
                    id: 77,
                    type: 'SCHEDULE_CONFLICT',
                    title: 'Conflict',
                    referenceType: 'SCHEDULE_CONFLICT',
                    referenceId: 501,
                    isRead: false,
                  },
                ],
                page: 0,
                size: 20,
                totalElements: 1,
                totalPages: 1,
              },
            })
          }
          if (req.method === 'PATCH' && req.url === '/api/v1/notifications/77/read') {
            return noContent()
          }
          return serverError()
        })

        let latestState = m.scheduleApi.INITIAL_SCHEDULE_STATE
        const controller = m.scheduleApi.createScheduleController((s) => {
          latestState = s
        })
        await controller.setRange(
          '2026-12-06T17:00:00.000Z',
          '2026-12-13T17:00:00.000Z',
          'Asia/Ho_Chi_Minh',
        )
        expectEqual(latestState.calendar.status, 'ready', 'calendar ready')
        expectEqual(latestState.calendar.conflicts.length, 1, '1 active conflict')
        expectEqual(latestState.calendar.conflicts[0].sessionId, 88, 'conflict sessionId')
        expectEqual(
          m.scheduleApi.deriveScheduleView(latestState).calendarConflicts[0].reasonCode,
          'FIXED_EVENT_OVERLAP',
          'deriveScheduleView exposes calendarConflicts',
        )

        // Marking the SCHEDULE_CONFLICT notification as read leaves active calendar conflicts visible.
        m.notifications.startNotifications()
        m.notifications.openNotificationList()
        await settleMany()
        expectEqual((await m.notifications.markNotificationAsRead(77)).status, 'ok', 'mark read')
        expectEqual(
          latestState.calendar.conflicts.length,
          1,
          'active calendar conflict remains visible after mark-read',
        )
        m.notifications.stopNotifications()

        // Account switch immediately clears calendar conflicts.
        store.set(KEY, 'fake-b')
        controller.syncWithStorage()
        expectEqual(latestState.calendar.status, 'loading', 'calendar cleared on account switch')
        expectEqual(
          m.scheduleApi.deriveScheduleView(latestState).calendarConflicts.length,
          0,
          'conflicts cleared on account switch',
        )
      },
    )

    await check(
      'T31g',
      'WP-5 accepted detail & TASK_UPDATED deep link: uses task.groupId, handles available/missing/foreign-account assignments without Leader lookup',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        const pendingItemA = {
          id: 5,
          assigneeUserId: 1,
          assignmentStatus: 'PENDING',
          task: {
            taskId: 105,
            groupId: 7,
            title: 'Pending A',
            priority: 'HIGH',
            taskStatus: 'TODO',
            taskVersion: 2,
          },
        }
        const acceptedItemA = {
          id: 12,
          assigneeUserId: 1,
          assignmentStatus: 'ACCEPTED',
          task: {
            taskId: 202,
            groupId: 9,
            title: 'Accepted A',
            priority: 'MEDIUM',
            taskStatus: 'TODO',
            taskVersion: 4,
          },
        }
        const acceptedItemB = {
          id: 21,
          assigneeUserId: 2,
          assignmentStatus: 'ACCEPTED',
          task: {
            taskId: 301,
            groupId: 11,
            title: 'Accepted B',
            priority: 'LOW',
            taskStatus: 'TODO',
            taskVersion: 1,
          },
        }

        useFakeFetch((req) => {
          const auth = req.auth
          if (req.method === 'GET' && req.url === '/api/v1/assignments?status=PENDING') {
            return auth === 'Bearer fake-a' ? listBody(pendingItemA) : listBody()
          }
          if (req.method === 'GET' && req.url === '/api/v1/assignments?status=ACCEPTED') {
            return auth === 'Bearer fake-a' ? listBody(acceptedItemA) : listBody(acceptedItemB)
          }
          if (req.method === 'GET' && req.url === '/api/v1/groups/7/tasks/105') {
            return json(200, {
              success: true,
              data: {
                id: 105,
                title: 'Pending A',
                description: 'Full pending description',
                priority: 'HIGH',
                status: 'TODO',
                estimatedDurationMinutes: 45,
                taskVersion: 2,
                category: 'STUDY',
              },
            })
          }
          if (req.method === 'GET' && req.url === '/api/v1/groups/9/tasks/202') {
            return json(200, {
              success: true,
              data: {
                id: 202,
                title: 'Accepted A',
                description: 'Full accepted description',
                priority: 'MEDIUM',
                status: 'TODO',
                estimatedDurationMinutes: 60,
                taskVersion: 4,
                category: 'WORK',
                referenceLinks: [{ label: 'Spec', url: 'https://example.com/spec' }],
              },
            })
          }
          if (req.method === 'PATCH' && req.url === '/api/v1/assignments/12/task-status') {
            return json(200, {
              success: true,
              data: {
                ...acceptedItemA,
                task: { ...acceptedItemA.task, taskStatus: 'IN_PROGRESS', taskVersion: 5 },
              },
            })
          }
          return json(500, { success: false, code: 'INTERNAL_ERROR', message: 'unexpected' })
        })

        // Deep-link query param validation
        expectEqual(m.inboxDeepLink.parseAssignmentReferenceParam('42'), 42, 'valid assignmentId')
        expectEqual(m.inboxDeepLink.parseAssignmentReferenceParam('0'), null, 'zero rejected')
        expectEqual(m.inboxDeepLink.parseAssignmentReferenceParam('-5'), null, 'negative rejected')
        expectEqual(
          m.inboxDeepLink.parseAssignmentReferenceParam('abc'),
          null,
          'non-numeric rejected',
        )

        m.inbox.openInbox()
        m.accepted.openAccepted()
        await settleMany()

        try {
          // 1. Available in Pending -> opens GroupTaskDetail using task.groupId (7) & task.taskId (105).
          const pendingMatch = m.inboxDeepLink.resolveAssignmentDeepLink(
            5,
            m.inbox.getInboxSnapshot(),
            m.accepted.getAcceptedSnapshot(),
          )
          expectEqual(pendingMatch.status, 'found-pending', 'deep link finds Pending assignment')
          expectEqual(await m.inbox.openPendingDetail(5), true, 'opens Pending GroupTaskDetail')
          const pDetail = m.inbox.getInboxSnapshot().detail
          expectEqual(pDetail.status, 'ready', 'Pending detail ready')
          expectEqual(
            pDetail.status === 'ready' ? pDetail.task.description : '',
            'Full pending description',
            'Pending full description shown',
          )

          // 2. Available in Accepted -> opens GroupTaskDetail using task.groupId (9) & task.taskId (202).
          const acceptedMatch = m.inboxDeepLink.resolveAssignmentDeepLink(
            12,
            m.inbox.getInboxSnapshot(),
            m.accepted.getAcceptedSnapshot(),
          )
          expectEqual(acceptedMatch.status, 'found-accepted', 'deep link finds Accepted assignment')
          expectEqual(
            await m.accepted.openAcceptedDetail(12),
            true,
            'opens Accepted GroupTaskDetail',
          )
          const aDetail = m.accepted.getAcceptedSnapshot().detail
          expectEqual(aDetail.status, 'ready', 'Accepted detail ready')
          expectEqual(
            aDetail.status === 'ready' ? aDetail.task.referenceLinks?.[0]?.url : '',
            'https://example.com/spec',
            'Accepted referenceLinks loaded',
          )

          // Status transition keeps open Accepted detail version & status synced.
          expectEqual(
            (await m.accepted.changeTaskStatus(12, 'IN_PROGRESS')).status,
            'ok',
            'status updated',
          )
          const aDetailAfterPatch = m.accepted.getAcceptedSnapshot().detail
          expectEqual(
            aDetailAfterPatch.status === 'ready' ? aDetailAfterPatch.task.status : '',
            'IN_PROGRESS',
            'Accepted detail synced new status',
          )
          expectEqual(
            aDetailAfterPatch.status === 'ready' ? aDetailAfterPatch.task.taskVersion : -1,
            5,
            'Accepted detail synced new version',
          )

          // 3. Missing assignment -> clear unavailable status without Leader lookup (/assignments/{id}).
          const missing = m.inboxDeepLink.resolveAssignmentDeepLink(
            999,
            m.inbox.getInboxSnapshot(),
            m.accepted.getAcceptedSnapshot(),
          )
          expectEqual(missing.status, 'unavailable', 'missing assignment unavailable')
          expectEqual(
            missing.status === 'unavailable' ? missing.reason : '',
            'missing-or-foreign',
            'missing reason',
          )
          expectEqual(m.inbox.getInboxSnapshot().status, 'ready', 'inbox remains usable')

          // 4. Assignment belonging to another account -> isolated & unavailable after account switch.
          m.auth.setToken('fake-b')
          await settleMany()
          expectEqual(
            m.accepted.getAcceptedSnapshot().detail.status,
            'closed',
            'Accepted detail cleared on account switch',
          )
          const foreign = m.inboxDeepLink.resolveAssignmentDeepLink(
            5,
            m.inbox.getInboxSnapshot(),
            m.accepted.getAcceptedSnapshot(),
          )
          expectEqual(foreign.status, 'unavailable', 'foreign assignment unavailable to account b')
          expectEqual(
            foreign.status === 'unavailable' ? foreign.reason : '',
            'missing-or-foreign',
            'foreign reason',
          )
          expectEqual(
            calls.some((c) => /^\/api\/v1\/assignments\/\d+$/.test(c.url)),
            false,
            'never calls Leader-only GET /v1/assignments/{id} for assignee detail or TASK_UPDATED',
          )
        } finally {
          m.inbox.closeInbox()
          m.accepted.closeAccepted()
        }
      },
    )

    await check(
      'T31h',
      'WP-5 TASK_UPDATED deep-link retry: retains assignmentId on load failure, retries on Reload to open exact authorized task, and clears on resolution or missing/foreign',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        const pendingA = {
          id: 5,
          assigneeUserId: 1,
          assignmentStatus: 'PENDING',
          task: {
            taskId: 105,
            groupId: 7,
            title: 'Pending A',
            priority: 'HIGH',
            taskStatus: 'TODO',
            taskVersion: 2,
          },
        }
        const acceptedA = {
          id: 12,
          assigneeUserId: 1,
          assignmentStatus: 'ACCEPTED',
          task: {
            taskId: 202,
            groupId: 9,
            title: 'Accepted A',
            priority: 'MEDIUM',
            taskStatus: 'TODO',
            taskVersion: 4,
          },
        }

        let pendingFail = true
        let acceptedFail = true
        useFakeFetch((req) => {
          const auth = req.auth
          if (req.method === 'GET' && req.url === '/api/v1/assignments?status=PENDING') {
            if (auth !== 'Bearer fake-a') return listBody()
            return pendingFail
              ? json(500, { success: false, code: 'INTERNAL_ERROR', message: 'down' })
              : listBody(pendingA)
          }
          if (req.method === 'GET' && req.url === '/api/v1/assignments?status=ACCEPTED') {
            if (auth !== 'Bearer fake-a') return listBody()
            return acceptedFail
              ? json(500, { success: false, code: 'INTERNAL_ERROR', message: 'down' })
              : listBody(acceptedA)
          }
          if (req.method === 'GET' && req.url === '/api/v1/groups/7/tasks/105') {
            return json(200, {
              success: true,
              data: {
                id: 105,
                title: 'Pending A',
                description: 'Retried pending detail',
                priority: 'HIGH',
                status: 'TODO',
                estimatedDurationMinutes: 45,
                taskVersion: 2,
                category: 'STUDY',
              },
            })
          }
          if (req.method === 'GET' && req.url === '/api/v1/groups/9/tasks/202') {
            return json(200, {
              success: true,
              data: {
                id: 202,
                title: 'Accepted A',
                description: 'Retried accepted detail',
                priority: 'MEDIUM',
                status: 'TODO',
                estimatedDurationMinutes: 60,
                taskVersion: 4,
                category: 'WORK',
              },
            })
          }
          return json(500, { success: false, code: 'INTERNAL_ERROR', message: 'unexpected' })
        })

        m.inbox.openInbox()
        m.accepted.openAccepted()
        await settleMany()

        try {
          // 1. Initial load fails -> retains assignmentId so Reload can retry.
          const onError = m.inboxDeepLink.evaluateAssignmentDeepLink(
            5,
            m.inbox.getInboxSnapshot(),
            m.accepted.getAcceptedSnapshot(),
          )
          expectEqual(onError.action, 'retry-on-reload', 'enters retry-on-reload on load failure')
          expectEqual(onError.clearParam, false, 'retains assignmentId when load fails')

          // 2. Reload succeeds -> resolves Pending assignment and clears assignmentId.
          pendingFail = false
          await Promise.all([m.accepted.refreshAccepted(), m.inbox.refreshInbox()])
          const afterReloadPending = m.inboxDeepLink.evaluateAssignmentDeepLink(
            5,
            m.inbox.getInboxSnapshot(),
            m.accepted.getAcceptedSnapshot(),
          )
          expectEqual(afterReloadPending.action, 'open-pending', 'opens pending after Reload')
          expectEqual(afterReloadPending.clearParam, true, 'clears assignmentId after resolution')
          expectEqual(afterReloadPending.notice, null, 'clears prior load-error notice')
          expectEqual(await m.inbox.openPendingDetail(5), true, 'loads exact pending task detail')
          const pDetail = m.inbox.getInboxSnapshot().detail
          expectEqual(
            pDetail.status === 'ready' ? pDetail.task.description : '',
            'Retried pending detail',
            'exact authorized pending detail opened after Reload',
          )

          // 3. Accepted list failed while Pending succeeded -> retains ID -> Reload opens Accepted detail.
          const onAcceptedError = m.inboxDeepLink.evaluateAssignmentDeepLink(
            12,
            m.inbox.getInboxSnapshot(),
            m.accepted.getAcceptedSnapshot(),
          )
          expectEqual(
            onAcceptedError.action,
            'retry-on-reload',
            'retains assignmentId while Accepted list is in error',
          )
          expectEqual(onAcceptedError.clearParam, false, 'keeps param on Accepted error')

          acceptedFail = false
          await m.accepted.refreshAccepted()
          const afterReloadAccepted = m.inboxDeepLink.evaluateAssignmentDeepLink(
            12,
            m.inbox.getInboxSnapshot(),
            m.accepted.getAcceptedSnapshot(),
          )
          expectEqual(afterReloadAccepted.action, 'open-accepted', 'opens accepted after Reload')
          expectEqual(afterReloadAccepted.clearParam, true, 'clears assignmentId after accepted')
          expectEqual(await m.accepted.openAcceptedDetail(12), true, 'loads exact accepted detail')
          const aDetail = m.accepted.getAcceptedSnapshot().detail
          expectEqual(
            aDetail.status === 'ready' ? aDetail.task.description : '',
            'Retried accepted detail',
            'exact authorized accepted detail opened after Reload',
          )

          // 4. Both lists ready & item absent or belongs to another account -> clears param & shows unavailable.
          const missingOutcome = m.inboxDeepLink.evaluateAssignmentDeepLink(
            999,
            m.inbox.getInboxSnapshot(),
            m.accepted.getAcceptedSnapshot(),
          )
          expectEqual(missingOutcome.action, 'unavailable', 'missing item unavailable')
          expectEqual(missingOutcome.clearParam, true, 'clears param when confirmed unavailable')

          m.auth.setToken('fake-b')
          await settleMany()
          const foreignOutcome = m.inboxDeepLink.evaluateAssignmentDeepLink(
            5,
            m.inbox.getInboxSnapshot(),
            m.accepted.getAcceptedSnapshot(),
          )
          expectEqual(foreignOutcome.action, 'unavailable', 'foreign account item unavailable')
          expectEqual(foreignOutcome.clearParam, true, 'clears param on foreign account')
          expectEqual(
            calls.some((c) => /^\/api\/v1\/assignments\/\d+$/.test(c.url)),
            false,
            'never calls Leader-only assignment lookup',
          )
        } finally {
          m.inbox.closeInbox()
          m.accepted.closeAccepted()
        }
      },
    )

    await check(
      'T32a',
      'WP-6a personal dashboard: nav exposes Tổng quan, default /tasks, summary totals & empty',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        expectEqual(m.nav.DEFAULT_APP_PATH, '/tasks', 'default path remains /tasks')
        expectEqual(
          m.nav.MAIN_NAV.some((item) => item.path === '/overview' && item.label === 'Tổng quan'),
          true,
          'Tổng quan exposed in sidebar',
        )

        useFakeFetch(() =>
          json(200, {
            success: true,
            data: { total: 7, completed: 3, inProgress: 2, overdue: 1, dueSoon: 4 },
          }),
        )
        const summary = await m.dashboardApi.getDashboardSummary()
        expectEqual(calls[0].url, '/api/v1/dashboard/summary', 'summary URL')
        expectEqual(
          JSON.stringify(summary),
          JSON.stringify({ total: 7, completed: 3, inProgress: 2, overdue: 1, dueSoon: 4 }),
          'totals',
        )

        const empty = m.dashboardApi.normalizeDashboardSummary({})
        expectEqual(
          JSON.stringify(empty),
          JSON.stringify({ total: 0, completed: 0, inProgress: 0, overdue: 0, dueSoon: 0 }),
          'empty',
        )
      },
    )

    await check(
      'T32b',
      'WP-6a group dashboard: cancelled, null completionRate, former/unattributed, 403 & account isolation',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        let pendingResolve = null
        let mode = 'ready'
        useFakeFetch((req) => {
          if (req.url === '/api/v1/groups/10/dashboard' && req.auth === 'Bearer fake-a') {
            if (mode === 'delayed') {
              return new Promise((resolve) => {
                pendingResolve = resolve
              })
            }
            if (mode === 'forbidden') return json(403, { success: false, code: 'FORBIDDEN' })
            if (mode === 'empty') {
              return json(200, {
                success: true,
                data: {
                  groupId: 10,
                  totalTasks: 2,
                  todo: 0,
                  inProgress: 0,
                  completed: 0,
                  cancelled: 2,
                  completionDenominator: 0,
                  completionRate: null,
                  workloads: [],
                  completedBy: [],
                  completedByFormerMembers: 0,
                  completedUnattributed: 0,
                },
              })
            }
            return json(200, {
              success: true,
              data: {
                groupId: 10,
                totalTasks: 10,
                todo: 2,
                inProgress: 2,
                completed: 5,
                cancelled: 1,
                completionDenominator: 9,
                completionRate: 5 / 9,
                workloads: [{ assigneeUserId: 1, pendingAssignments: 1, acceptedAssignments: 2 }],
                completedBy: [{ userId: 1, completedTasks: 2 }],
                completedByFormerMembers: 2,
                completedUnattributed: 1,
              },
            })
          }
          return json(200, { success: true, data: { groupId: 10, totalTasks: 0, cancelled: 0 } })
        })

        const close = m.groupDashboardStore.openGroupDashboard(10)
        try {
          await settleMany()
          const s1 = m.groupDashboardStore.getGroupDashboardSnapshot()
          expectEqual(s1.status, 'ready', 'ready')
          expectEqual(s1.data.cancelled, 1, 'cancelled separate')
          expectEqual(s1.data.completed, 5, 'backend completion total')
          expectEqual(s1.data.completedByFormerMembers, 2, 'former members anonymous count')
          expectEqual(s1.data.completedUnattributed, 1, 'unattributed separate')
          expectEqual(
            m.groupDashboardStore.formatGroupCompletionRate(s1.data.completionRate),
            '56%',
            'rate %',
          )

          mode = 'empty'
          m.groupDashboardStore.reloadGroupDashboard()
          await settleMany()
          const sEmpty = m.groupDashboardStore.getGroupDashboardSnapshot()
          expectEqual(sEmpty.status, 'ready', 'empty ready')
          expectEqual(sEmpty.data.completionRate, null, 'null completionRate')
          expectEqual(
            m.groupDashboardStore.formatGroupCompletionRate(sEmpty.data.completionRate),
            'Chưa có công việc để tính tỷ lệ',
            'null rate label',
          )

          mode = 'forbidden'
          m.groupDashboardStore.reloadGroupDashboard()
          await settleMany()
          const sForb = m.groupDashboardStore.getGroupDashboardSnapshot()
          expectEqual(sForb.status, 'error', '403 error')
          expectEqual(sForb.code, 'FORBIDDEN', '403 code')
          expectEqual(sForb.data, undefined, '403 clears data')

          // Account switch drops in-flight response for account A
          mode = 'delayed'
          m.groupDashboardStore.reloadGroupDashboard()
          m.auth.setToken('fake-b')
          if (pendingResolve) {
            pendingResolve(
              json(200, {
                success: true,
                data: { groupId: 10, totalTasks: 99, completed: 99, cancelled: 0 },
              }),
            )
          }
          await settleMany()
          const afterSwitch = m.groupDashboardStore.getGroupDashboardSnapshot()
          expectEqual(
            afterSwitch.status === 'ready' ? afterSwitch.data.totalTasks : -1,
            0,
            'account B never sees account A delayed data',
          )
        } finally {
          close()
        }
      },
    )

    await check(
      'T32c',
      'WP-6b my assignment history: pagination, server order, snapshots, canOpen & account switch',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        let delayedResolve = null
        useFakeFetch((req) => {
          if (
            req.url === '/api/v1/assignments/history?page=0&size=20' &&
            req.auth === 'Bearer fake-a'
          ) {
            return json(200, {
              success: true,
              data: {
                content: [
                  {
                    id: 201,
                    assignmentId: 88,
                    seq: 2,
                    eventType: 'REVOKED',
                    fromStatus: 'ACCEPTED',
                    toStatus: 'REVOKED',
                    groupId: 5,
                    groupName: 'Nhóm cũ',
                    taskId: 44,
                    taskTitle: 'Task đã rời nhóm',
                    snapshotAvailable: true,
                    canOpen: false,
                    reasonCode: 'MEMBERSHIP_ENDED',
                    budgetMinutes: 60,
                    completedMinutes: 30,
                  },
                  {
                    id: 200,
                    assignmentId: 87,
                    seq: 1,
                    eventType: 'CREATED',
                    groupId: 6,
                    groupName: null,
                    taskId: 45,
                    taskTitle: null,
                    snapshotAvailable: false,
                    canOpen: true,
                  },
                ],
                page: 0,
                size: 20,
                totalElements: 2,
                totalPages: 2,
                last: false,
              },
            })
          }
          if (
            req.url === '/api/v1/assignments/history?page=1&size=20' &&
            req.auth === 'Bearer fake-a'
          ) {
            return new Promise((resolve) => {
              delayedResolve = resolve
            })
          }
          return json(200, {
            success: true,
            data: { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true },
          })
        })

        const close = m.assignmentHistoryStore.openMyHistory()
        try {
          await settleMany()
          const s1 = m.assignmentHistoryStore.getMyHistorySnapshot()
          expectEqual(s1.status, 'ready', 'ready')
          expectEqual(
            JSON.stringify(s1.items.map((x) => x.id)),
            JSON.stringify([201, 200]),
            'preserves server order',
          )
          expectEqual(
            m.assignmentHistoryStore.historyLiveTaskLink(s1.items[0]),
            null,
            'canOpen false -> no link',
          )
          expectEqual(
            m.assignmentHistoryStore.historyLiveTaskLink(s1.items[1]),
            '/groups/6?taskId=45',
            'canOpen true -> live link',
          )
          expectEqual(
            m.assignmentHistoryStore.historyTaskTitleOf(s1.items[1]),
            'Không có dữ liệu',
            'missing snapshot title',
          )
          expectEqual(
            m.assignmentHistoryStore.historyGroupNameOf(s1.items[1]),
            'Không có dữ liệu',
            'missing snapshot groupName',
          )

          m.assignmentHistoryStore.goToMyHistoryPage(1)
          m.auth.setToken('fake-b')
          if (delayedResolve) {
            delayedResolve(
              json(200, {
                success: true,
                data: {
                  content: [{ id: 999, taskTitle: 'Leak from A' }],
                  page: 1,
                  size: 20,
                  totalElements: 1,
                  totalPages: 2,
                  last: true,
                },
              }),
            )
          }
          await settleMany()
          const afterSwitch = m.assignmentHistoryStore.getMyHistorySnapshot()
          expectEqual(afterSwitch.items.length, 0, 'account B drops late page 1 of account A')
        } finally {
          close()
        }
      },
    )

    await check(
      'T32d',
      'WP-6b group assignment history: Leader-only 403, retry on 5xx, pagination',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        let failOnce = true
        useFakeFetch((req) => {
          if (req.url === '/api/v1/groups/12/assignment-history?page=0&size=20') {
            if (failOnce) {
              failOnce = false
              return json(500, { success: false, code: 'INTERNAL_ERROR' })
            }
            return json(200, {
              success: true,
              data: {
                content: [
                  {
                    id: 10,
                    assignmentId: 3,
                    seq: 1,
                    eventType: 'CREATED',
                    canOpen: true,
                    groupId: 12,
                    taskId: 7,
                    taskTitle: 'A',
                    snapshotAvailable: true,
                  },
                ],
                page: 0,
                size: 20,
                totalElements: 1,
                totalPages: 1,
                last: true,
              },
            })
          }
          return json(403, { success: false, code: 'FORBIDDEN' })
        })

        const close = m.assignmentHistoryStore.openGroupHistory(12)
        try {
          await settleMany()
          const errState = m.assignmentHistoryStore.getGroupHistorySnapshot()
          expectEqual(errState.status, 'error', '500 error')
          expectEqual(errState.errorCode, 'OTHER', 'retryable errorCode')

          m.assignmentHistoryStore.reloadGroupHistory()
          await settleMany()
          const okState = m.assignmentHistoryStore.getGroupHistorySnapshot()
          expectEqual(okState.status, 'ready', 'retry succeeds')
          expectEqual(okState.items.length, 1, '1 item loaded')
        } finally {
          close()
        }

        const closeForb = m.assignmentHistoryStore.openGroupHistory(99)
        try {
          await settleMany()
          const forbState = m.assignmentHistoryStore.getGroupHistorySnapshot()
          expectEqual(forbState.status, 'error', '403 error')
          expectEqual(forbState.errorCode, 'FORBIDDEN', '403 FORBIDDEN')
          expectEqual(forbState.items.length, 0, '403 clears items')
        } finally {
          closeForb()
        }
      },
    )

    await check(
      'T32e',
      'WP-6b deadline reminders: Vietnamese labels & TASK / TASK_ASSIGNMENT destinations',
      async () => {
        const m = await load(server)
        expectEqual(
          m.notificationsApi.NOTIFICATION_TYPE_LABEL.DEADLINE_REMINDER,
          'Nhắc hạn chót',
          'DEADLINE_REMINDER label',
        )
        expectEqual(
          m.notificationsApi.NOTIFICATION_TYPE_LABEL.TASK_OVERDUE,
          'Công việc quá hạn',
          'TASK_OVERDUE label',
        )
        expectEqual(
          m.notificationsApi.notificationLink('DEADLINE_REMINDER', {
            referenceType: 'TASK',
            referenceId: 42,
          }),
          '/tasks?taskId=42',
          'DEADLINE_REMINDER TASK -> /tasks?taskId=42',
        )
        expectEqual(
          m.notificationsApi.notificationLink('TASK_OVERDUE', {
            referenceType: 'TASK_ASSIGNMENT',
            referenceId: 77,
          }),
          '/groups/inbox?assignmentId=77',
          'TASK_OVERDUE TASK_ASSIGNMENT -> /groups/inbox?assignmentId=77',
        )
        expectEqual(
          m.notificationsApi.notificationLink('DEADLINE_REMINDER', {
            referenceType: 'TASK',
            referenceId: 0,
          }),
          null,
          'invalid ref id -> null',
        )
        expectEqual(
          m.notificationsApi.notificationLink('TASK_ASSIGNED', {
            referenceType: 'TASK_ASSIGNMENT',
            referenceId: 1,
          }),
          '/groups/inbox',
          'existing TASK_ASSIGNED preserved',
        )
      },
    )

    await check(
      'T32f',
      'WP-6c dashboard tasks: all five metrics, pagination, zero results & detail destinations',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        expectEqual(
          JSON.stringify(m.dashboardApi.DASHBOARD_METRICS),
          JSON.stringify(['TOTAL', 'COMPLETED', 'IN_PROGRESS', 'DUE_SOON', 'OVERDUE']),
          'five metrics supported',
        )
        expectEqual(
          m.dashboardApi.dashboardTaskDestination({ taskId: 11, groupId: null }),
          '/tasks?taskId=11',
          'personal task destination',
        )
        expectEqual(
          m.dashboardApi.dashboardTaskDestination({ taskId: 22, groupId: 8 }),
          '/groups/8?taskId=22',
          'group task destination',
        )
        expectEqual(
          m.dashboardApi.dashboardTaskDestination({ taskId: 0, groupId: null }),
          null,
          'invalid taskId -> null',
        )

        useFakeFetch((req) => {
          if (req.url === '/api/v1/dashboard/tasks?metric=TOTAL&page=0&size=20') {
            return json(200, {
              success: true,
              data: {
                content: [
                  { taskId: 11, groupId: null, title: 'Personal', status: 'TODO' },
                  { taskId: 22, groupId: 8, title: 'Group', status: 'IN_PROGRESS' },
                ],
                page: 0,
                size: 20,
                totalElements: 25,
                totalPages: 2,
                last: false,
              },
            })
          }
          if (req.url === '/api/v1/dashboard/tasks?metric=TOTAL&page=1&size=20') {
            return json(200, {
              success: true,
              data: {
                content: [{ taskId: 33, groupId: null, title: 'Page 2 item', status: 'TODO' }],
                page: 1,
                size: 20,
                totalElements: 25,
                totalPages: 2,
                last: true,
              },
            })
          }
          if (req.url === '/api/v1/dashboard/tasks?metric=OVERDUE&page=0&size=20') {
            return json(200, {
              success: true,
              data: {
                content: [],
                page: 0,
                size: 20,
                totalElements: 0,
                totalPages: 0,
                last: true,
              },
            })
          }
          return json(200, {
            success: true,
            data: { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true },
          })
        })

        const close = m.dashboardTasksStore.openDashboardTasks()
        try {
          m.dashboardTasksStore.selectDashboardMetric('TOTAL')
          await settleMany()
          const s0 = m.dashboardTasksStore.getDashboardTasksSnapshot()
          expectEqual(s0.status, 'ready', 'TOTAL page 0 ready')
          expectEqual(s0.totalElements, 25, 'totalElements')
          expectEqual(
            JSON.stringify(s0.items.map((x) => x.taskId)),
            JSON.stringify([11, 22]),
            'preserves server order',
          )

          m.dashboardTasksStore.goToDashboardTasksPage(1)
          await settleMany()
          const s1 = m.dashboardTasksStore.getDashboardTasksSnapshot()
          expectEqual(s1.page, 1, 'page 1')
          expectEqual(s1.items[0].taskId, 33, 'page 1 item')

          // Switching metrics resets to page 0 and supports zero results.
          for (const metric of ['COMPLETED', 'IN_PROGRESS', 'DUE_SOON', 'OVERDUE']) {
            m.dashboardTasksStore.selectDashboardMetric(metric)
            await settleMany()
            const sm = m.dashboardTasksStore.getDashboardTasksSnapshot()
            expectEqual(sm.metric, metric, `metric ${metric}`)
            expectEqual(sm.page, 0, `${metric} resets to page 0`)
          }
          const sEmpty = m.dashboardTasksStore.getDashboardTasksSnapshot()
          expectEqual(sEmpty.items.length, 0, 'zero results empty list')
        } finally {
          close()
        }
      },
    )

    await check(
      'T32g',
      'WP-6c dashboard tasks: stale responses ignored after metric, page, account switch & 403/retry',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        const resolvers = new Map()
        let failOnce = false
        let forbid = false
        useFakeFetch((req) => {
          if (forbid) return json(403, { success: false, code: 'FORBIDDEN' })
          if (failOnce) {
            failOnce = false
            return json(500, { success: false, code: 'INTERNAL_ERROR' })
          }
          if (req.url === '/api/v1/dashboard/tasks?metric=DUE_SOON&page=0&size=20') {
            return new Promise((resolve) => resolvers.set('dueSoon0', resolve))
          }
          if (req.url === '/api/v1/dashboard/tasks?metric=OVERDUE&page=0&size=20') {
            return new Promise((resolve) => resolvers.set('overdue0', resolve))
          }
          if (req.url === '/api/v1/dashboard/tasks?metric=OVERDUE&page=1&size=20') {
            return new Promise((resolve) => resolvers.set('overdue1', resolve))
          }
          return json(200, {
            success: true,
            data: { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true },
          })
        })

        const close = m.dashboardTasksStore.openDashboardTasks()
        try {
          // 1. Metric switch: late DUE_SOON response is ignored after switching to OVERDUE.
          m.dashboardTasksStore.selectDashboardMetric('DUE_SOON')
          m.dashboardTasksStore.selectDashboardMetric('OVERDUE')
          resolvers.get('dueSoon0')(
            json(200, {
              success: true,
              data: {
                content: [{ taskId: 999, title: 'Stale DUE_SOON' }],
                page: 0,
                size: 20,
                totalElements: 1,
                totalPages: 1,
                last: true,
              },
            }),
          )
          await settleMany()
          expectEqual(
            m.dashboardTasksStore.getDashboardTasksSnapshot().items.length,
            0,
            'stale metric response ignored',
          )

          // 2. Page switch: late page 0 ignored after moving to page 1.
          m.dashboardTasksStore.goToDashboardTasksPage(1)
          resolvers.get('overdue0')(
            json(200, {
              success: true,
              data: {
                content: [{ taskId: 888, title: 'Stale page 0' }],
                page: 0,
                size: 20,
                totalElements: 21,
                totalPages: 2,
                last: false,
              },
            }),
          )
          await settleMany()
          expectEqual(
            m.dashboardTasksStore.getDashboardTasksSnapshot().items.length,
            0,
            'stale page response ignored',
          )

          // 3. Account switch: clears panel and ignores late page 1 of account A.
          m.auth.setToken('fake-b')
          resolvers.get('overdue1')(
            json(200, {
              success: true,
              data: {
                content: [{ taskId: 777, title: 'Leak from A' }],
                page: 1,
                size: 20,
                totalElements: 21,
                totalPages: 2,
                last: true,
              },
            }),
          )
          await settleMany()
          const afterSwitch = m.dashboardTasksStore.getDashboardTasksSnapshot()
          expectEqual(afterSwitch.metric, null, 'account switch clears metric')
          expectEqual(afterSwitch.items.length, 0, 'account switch drops late response')

          // 4. Error + retry, and 403 clearing rows.
          failOnce = true
          m.dashboardTasksStore.selectDashboardMetric('TOTAL')
          await settleMany()
          expectEqual(
            m.dashboardTasksStore.getDashboardTasksSnapshot().status,
            'error',
            '500 error',
          )
          m.dashboardTasksStore.reloadDashboardTasks()
          await settleMany()
          expectEqual(m.dashboardTasksStore.getDashboardTasksSnapshot().status, 'ready', 'retry ok')

          forbid = true
          m.dashboardTasksStore.reloadDashboardTasks()
          await settleMany()
          expectEqual(
            m.dashboardTasksStore.getDashboardTasksSnapshot().errorCode,
            'FORBIDDEN',
            '403',
          )
          expectEqual(
            m.dashboardTasksStore.getDashboardTasksSnapshot().items.length,
            0,
            '403 clears',
          )
        } finally {
          close()
        }
      },
    )

    await check(
      'T32h',
      'WP-6d group dashboard tasks: status mapping, Total omits status, pagination & detail retention',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        expectEqual(
          m.groupDashboardTasksStore.groupDashboardCardStatus('TOTAL'),
          undefined,
          'TOTAL omits status',
        )
        expectEqual(
          m.groupDashboardTasksStore.groupDashboardCardStatus('TODO'),
          'TODO',
          'TODO maps to TODO',
        )
        expectEqual(
          m.groupDashboardTasksStore.groupDashboardCardStatus('IN_PROGRESS'),
          'IN_PROGRESS',
          'IN_PROGRESS maps to IN_PROGRESS',
        )
        expectEqual(
          m.groupDashboardTasksStore.groupDashboardCardStatus('COMPLETED'),
          'COMPLETED',
          'COMPLETED maps to COMPLETED',
        )
        expectEqual(
          m.groupDashboardTasksStore.groupDashboardCardStatus('CANCELLED'),
          'CANCELLED',
          'CANCELLED maps to CANCELLED',
        )

        const taskRow = (id, status) => ({
          id,
          title: `Task ${id}`,
          priority: 'MEDIUM',
          status,
          estimatedDurationMinutes: 30,
          deadline: null,
          assignee: null,
        })

        useFakeFetch((req) => {
          if (req.url === '/api/v1/groups/10/tasks?page=0&size=20') {
            return json(200, {
              success: true,
              data: {
                content: [taskRow(101, 'CANCELLED'), taskRow(102, 'TODO')],
                page: 0,
                size: 20,
                totalElements: 22,
                totalPages: 2,
                last: false,
              },
            })
          }
          if (req.url === '/api/v1/groups/10/tasks?page=1&size=20') {
            return json(200, {
              success: true,
              data: {
                content: [taskRow(103, 'TODO')],
                page: 1,
                size: 20,
                totalElements: 22,
                totalPages: 2,
                last: true,
              },
            })
          }
          if (req.url === '/api/v1/groups/10/tasks/103') {
            return json(200, {
              success: true,
              data: {
                ...taskRow(103, 'TODO'),
                description: 'Detail 103',
                taskVersion: 1,
                category: 'WORK',
                referenceLinks: [],
              },
            })
          }
          return json(200, {
            success: true,
            data: { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true },
          })
        })

        // Existing unfiltered 3-arg listGroupTasks still omits status.
        const unfiltered = await m.groupTasksApi.listGroupTasks(10, 0, 20)
        expectEqual(unfiltered.totalElements, 22, 'existing unfiltered caller works')

        const close = m.groupDashboardTasksStore.openGroupDashboardTasks(10)
        try {
          m.groupDashboardTasksStore.selectGroupDashboardCard('TOTAL')
          await settleMany()
          expectEqual(
            calls.some((c) => c.url === '/api/v1/groups/10/tasks?page=0&size=20'),
            true,
            'TOTAL omits status param',
          )
          const s0 = m.groupDashboardTasksStore.getGroupDashboardTasksSnapshot()
          expectEqual(
            JSON.stringify(s0.tasks.map((t) => t.id)),
            JSON.stringify([101, 102]),
            'preserves server order',
          )
          expectEqual(s0.totalElements, 22, 'uses server totalElements')

          m.groupDashboardTasksStore.goToGroupDashboardTasksPage(1)
          await settleMany()
          expectEqual(m.groupDashboardTasksStore.getGroupDashboardTasksSnapshot().page, 1, 'page 1')

          // Open & close detail retains selected card and page.
          m.groupDashboardTasksStore.openDashboardTaskDetail(103)
          await settleMany()
          expectEqual(
            m.groupDashboardTasksStore.getGroupDashboardTasksSnapshot().detail.status,
            'ready',
            'detail ready',
          )
          m.groupDashboardTasksStore.closeDashboardTaskDetail()
          const afterClose = m.groupDashboardTasksStore.getGroupDashboardTasksSnapshot()
          expectEqual(afterClose.detail.status, 'closed', 'detail closed')
          expectEqual(afterClose.card, 'TOTAL', 'retains selected card')
          expectEqual(afterClose.page, 1, 'retains page')

          // Switching cards sends status=<STATUS> and resets to page 0.
          for (const card of ['TODO', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']) {
            m.groupDashboardTasksStore.selectGroupDashboardCard(card)
            await settleMany()
            expectEqual(
              calls.some((c) => c.url === `/api/v1/groups/10/tasks?page=0&size=20&status=${card}`),
              true,
              `card ${card} sends status=${card} at page 0`,
            )
            expectEqual(
              m.groupDashboardTasksStore.getGroupDashboardTasksSnapshot().page,
              0,
              `${card} resets to page 0`,
            )
          }
        } finally {
          close()
        }
      },
    )

    await check(
      'T32i',
      'WP-6d group dashboard tasks: stale responses ignored after filter, page, group & account switch',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const m = await load(server)
        const resolvers = new Map()
        useFakeFetch((req) => {
          if (req.url === '/api/v1/groups/10/tasks?page=0&size=20&status=TODO') {
            return new Promise((resolve) => resolvers.set('g10Todo0', resolve))
          }
          if (req.url === '/api/v1/groups/10/tasks?page=0&size=20&status=COMPLETED') {
            return new Promise((resolve) => resolvers.set('g10Comp0', resolve))
          }
          if (req.url === '/api/v1/groups/10/tasks?page=1&size=20&status=COMPLETED') {
            return new Promise((resolve) => resolvers.set('g10Comp1', resolve))
          }
          if (req.url === '/api/v1/groups/11/tasks?page=0&size=20&status=TODO') {
            return new Promise((resolve) => resolvers.set('g11Todo0', resolve))
          }
          return json(200, {
            success: true,
            data: { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true },
          })
        })

        const taskPage = (id) =>
          json(200, {
            success: true,
            data: {
              content: [
                {
                  id,
                  title: `Stale ${id}`,
                  priority: 'LOW',
                  status: 'TODO',
                  estimatedDurationMinutes: 15,
                  deadline: null,
                  assignee: null,
                },
              ],
              page: 0,
              size: 20,
              totalElements: 1,
              totalPages: 1,
              last: true,
            },
          })

        let close = m.groupDashboardTasksStore.openGroupDashboardTasks(10)
        try {
          // 1. Filter/card switch drops late TODO response.
          m.groupDashboardTasksStore.selectGroupDashboardCard('TODO')
          m.groupDashboardTasksStore.selectGroupDashboardCard('COMPLETED')
          resolvers.get('g10Todo0')(taskPage(901))
          await settleMany()
          expectEqual(
            m.groupDashboardTasksStore.getGroupDashboardTasksSnapshot().tasks.length,
            0,
            'stale filter response ignored',
          )

          // 2. Page switch drops late page 0 response.
          m.groupDashboardTasksStore.goToGroupDashboardTasksPage(1)
          resolvers.get('g10Comp0')(taskPage(902))
          await settleMany()
          expectEqual(
            m.groupDashboardTasksStore.getGroupDashboardTasksSnapshot().tasks.length,
            0,
            'stale page response ignored',
          )

          // 3. Group switch drops late group 10 page 1 response.
          close()
          close = m.groupDashboardTasksStore.openGroupDashboardTasks(11)
          m.groupDashboardTasksStore.selectGroupDashboardCard('TODO')
          resolvers.get('g10Comp1')(taskPage(903))
          await settleMany()
          expectEqual(
            m.groupDashboardTasksStore.getGroupDashboardTasksSnapshot().tasks.length,
            0,
            'stale group response ignored',
          )

          // 4. Account switch drops late group 11 response.
          m.auth.setToken('fake-b')
          resolvers.get('g11Todo0')(taskPage(904))
          await settleMany()
          const afterSwitch = m.groupDashboardTasksStore.getGroupDashboardTasksSnapshot()
          expectEqual(afterSwitch.card, null, 'account switch clears card')
          expectEqual(afterSwitch.tasks.length, 0, 'stale account response ignored')
        } finally {
          close()
        }
      },
    )

    // ---------- T33: upgraded group availability planner (exactResults, alternativeClusters, DST, paging) ----------

    await check(
      'T33a',
      'common-times: exact POST body, server order for exactResults/alternativeClusters, zero availability, and paging',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { commonTimesStore } = await load(server)
        const page0 = {
          timezone: 'Asia/Ho_Chi_Minh',
          participantCount: 3,
          exactPage: 0,
          exactTotal: 2,
          alternativePage: 0,
          alternativeTotal: 2,
          exactResults: [
            {
              date: '2026-12-03',
              localTime: '09:00',
              timeStatus: 'VALID',
              availableCount: 0,
              satisfiesRequired: false,
              occurrences: [
                {
                  occurrence: 'FIRST',
                  utcOffset: '+07:00',
                  startAt: '2026-12-03T02:00:00Z',
                  endAt: '2026-12-03T03:00:00Z',
                  availableCount: 0,
                  satisfiesRequired: false,
                  participants: [
                    { userId: 1, status: 'UNCONFIRMED' },
                    { userId: 2, status: 'UNCONFIRMED' },
                    { userId: 3, status: 'UNCONFIRMED' },
                  ],
                },
              ],
            },
          ],
          alternativeClusters: [
            {
              startAt: '2026-12-03T03:00:00Z',
              endAt: '2026-12-03T04:00:00Z',
              availableCount: 3,
              satisfiesRequired: true,
              participants: [
                { userId: 1, status: 'AVAILABLE' },
                { userId: 2, status: 'AVAILABLE' },
                { userId: 3, status: 'AVAILABLE' },
              ],
              times: [
                {
                  startAt: '2026-12-03T03:00:00Z',
                  endAt: '2026-12-03T04:00:00Z',
                  utcOffset: '+07:00',
                },
              ],
            },
          ],
        }
        const page1Exact = {
          ...page0,
          exactPage: 1,
          exactResults: [
            {
              date: '2026-12-04',
              localTime: '09:00',
              timeStatus: 'VALID',
              availableCount: 3,
              satisfiesRequired: true,
              occurrences: [
                {
                  occurrence: 'FIRST',
                  utcOffset: '+07:00',
                  startAt: '2026-12-04T02:00:00Z',
                  endAt: '2026-12-04T03:00:00Z',
                  availableCount: 3,
                  satisfiesRequired: true,
                  participants: [],
                },
              ],
            },
          ],
          alternativeClusters: [],
        }

        let callCount = 0
        useFakeFetch((req) => {
          callCount += 1
          expectEqual(req.method, 'POST', 'POST method')
          expectEqual(req.url, '/api/v1/groups/12/availability/common-times', 'endpoint')
          return json(200, { success: true, data: callCount === 1 ? page0 : page1Exact })
        })

        const close = commonTimesStore.openCommonTimes(12)
        try {
          const payload = {
            startDate: '2026-12-03',
            endDate: '2026-12-12',
            durationMinutes: 60,
            participantIds: [1, 2, 3],
            requiredParticipantIds: [1],
            preferredDate: '2026-12-03',
            preferredTime: '09:00',
            dailyWindows: [{ start: '08:00', end: '18:00' }],
          }
          await commonTimesStore.searchCommonTimes(payload)
          expectEqual(
            calls[0].body,
            JSON.stringify({ ...payload, exactPage: 0, alternativePage: 0 }),
            'exact request body',
          )
          let snap = commonTimesStore.getCommonTimesSnapshot()
          expectEqual(snap.status, 'ready', 'ready')
          expectEqual(snap.data.exactResults.length, 1, 'exactResults page 0')
          expectEqual(snap.data.exactResults[0].availableCount, 0, 'keeps zero availability')
          expectEqual(snap.data.alternativeClusters.length, 1, 'alternativeClusters page 0')

          await commonTimesStore.loadMoreCommonTimes('exact')
          snap = commonTimesStore.getCommonTimesSnapshot()
          expectEqual(snap.data.exactResults.length, 2, 'appends exact page 1')
          expectEqual(snap.data.exactResults[1].date, '2026-12-04', 'preserves server order')
        } finally {
          close()
        }
      },
    )

    await check(
      'T33b',
      'common-times: validation enforces <= 30 days, 15-480 duration, dailyWindows, and preferredDate',
      async () => {
        reset()
        const { availability } = await load(server)
        const ok30 = availability.validateCommonTimesInput({
          startDate: '2026-12-01',
          endDate: '2026-12-30',
          durationMinutes: 60,
          participantIds: [1, 2],
          requiredParticipantIds: [1, 99],
          preferredDate: '2026-12-15',
          preferredTime: '09:30',
          dailyWindows: [{ start: '08:00', end: '12:00' }],
        })
        expectEqual(ok30.ok, true, '30 inclusive days valid')
        expectEqual(
          JSON.stringify(ok30.value.requiredParticipantIds),
          '[1]',
          'filters required to selected',
        )

        const over30 = availability.validateCommonTimesInput({
          startDate: '2026-12-01',
          endDate: '2026-12-31',
          durationMinutes: 60,
          participantIds: [1],
        })
        expectEqual(over30.ok, false, '31 days rejected')

        const badWindow = availability.validateCommonTimesInput({
          startDate: '2026-12-01',
          endDate: '2026-12-07',
          durationMinutes: 60,
          participantIds: [1],
          dailyWindows: [{ start: '17:00', end: '09:00' }],
        })
        expectEqual(badWindow.ok, false, 'reversed daily window rejected')
      },
    )

    await check(
      'T33c',
      'common-times: privacy-safe statuses (AVAILABLE/UNCONFIRMED) and repeated-time occurrence labels',
      async () => {
        reset()
        const { availability } = await load(server)
        expectEqual(
          availability.participantStatusLabel('AVAILABLE'),
          'Có thể tham gia',
          'AVAILABLE label',
        )
        expectEqual(
          availability.participantStatusLabel('UNCONFIRMED'),
          'Chưa xác nhận được',
          'UNCONFIRMED label',
        )
        expectEqual(
          availability.formatOccurrenceBadge('01:30', '-04:00', 'FIRST'),
          '01:30 (UTC-04:00, lần 1)',
          'FIRST occurrence badge',
        )
        expectEqual(
          availability.formatOccurrenceBadge('01:30', '-05:00', 'SECOND'),
          '01:30 (UTC-05:00, lần 2)',
          'SECOND occurrence badge',
        )
      },
    )

    await check(
      'T33d',
      'common-times: drops late responses on filter edit, account switch, close; exposes 400 fieldErrors',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { commonTimesStore, auth } = await load(server)
        const pending1 = deferred()
        const pending2 = deferred()
        let callIndex = 0
        useFakeFetch(() => {
          callIndex += 1
          if (callIndex === 1) return pending1.promise
          if (callIndex === 2) return pending2.promise
          return json(400, {
            success: false,
            code: 'INVALID_INPUT',
            message: 'Invalid roster',
            data: { participantIds: 'Thành viên không hợp lệ' },
          })
        })
        const close = commonTimesStore.openCommonTimes(12)
        try {
          const req = {
            startDate: '2026-12-03',
            endDate: '2026-12-09',
            durationMinutes: 60,
            participantIds: [1, 2],
          }
          const p1 = commonTimesStore.searchCommonTimes(req)
          commonTimesStore.invalidateCommonTimes()
          pending1.release(
            json(200, {
              success: true,
              data: {
                timezone: 'Asia/Ho_Chi_Minh',
                participantCount: 2,
                exactResults: [],
                alternativeClusters: [],
              },
            }),
          )
          await p1
          expectEqual(
            commonTimesStore.getCommonTimesSnapshot().status,
            'idle',
            'late response after input change ignored',
          )

          const p2 = commonTimesStore.searchCommonTimes(req)
          auth.setToken('fake-b')
          pending2.release(
            json(200, {
              success: true,
              data: {
                timezone: 'Asia/Ho_Chi_Minh',
                participantCount: 2,
                exactResults: [],
                alternativeClusters: [],
              },
            }),
          )
          await p2
          expectEqual(
            commonTimesStore.getCommonTimesSnapshot().status,
            'idle',
            'late response after account switch ignored',
          )

          await commonTimesStore.searchCommonTimes(req)
          const errSnap = commonTimesStore.getCommonTimesSnapshot()
          expectEqual(errSnap.status, 'error', '400 error status')
          expectEqual(
            errSnap.fieldErrors.participantIds,
            'Thành viên không hợp lệ',
            'fieldErrors preserved',
          )
        } finally {
          close()
        }
      },
    )

    await check(
      'T33e',
      'participant picker: searches by name or partial email and reconciles selected + required ids',
      async () => {
        reset()
        const { availability } = await load(server)
        const roster = [
          {
            userId: 1,
            fullName: 'Nguyễn Văn An',
            email: 'an.nguyen@example.com',
            status: 'ACTIVE',
          },
          {
            userId: 2,
            fullName: 'Trần Thị Bình',
            email: 'binh.tran@example.com',
            status: 'ACTIVE',
          },
          { userId: 3, fullName: 'Lê Cường', email: 'cuong.le@example.com', status: 'INACTIVE' },
        ]
        expectEqual(availability.activeMembersOf(roster).length, 2, 'only ACTIVE members')
        expectEqual(
          availability.filterParticipants(roster, 'binh.tran').length,
          1,
          'partial email match',
        )
        expectEqual(
          availability.reconcileRequiredParticipantIds([1, 2], [2]).join(','),
          '2',
          'required reconciled to selected',
        )
      },
    )

    await check(
      'T33f',
      'by-person: dayBusyRanges formats exact busy intervals in the account timezone',
      async () => {
        reset()
        const { availability } = await load(server)
        const zone = 'Asia/Ho_Chi_Minh'
        const bounds = availability.weekBoundaries('2026-11-30', zone)
        const busy = [{ startAt: '2026-11-30T02:00:00Z', endAt: '2026-11-30T03:30:00Z' }]
        expectEqual(
          JSON.stringify(availability.dayBusyRanges(busy, bounds[0], bounds[1], zone)),
          '["09:00–10:30"]',
          'exact busy range',
        )
      },
    )

    // ---------- T34: shared group events, notifications, and calendar integration ----------

    await check(
      'T34a',
      'group events: create payload, conflict reasons, exact slot recheck, and idempotent retry',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groupEventsApi, groupEventsStore } = await load(server)
        expectEqual(
          groupEventsApi.isValidHttpUrl('https://meet.google.com/abc'),
          true,
          'https valid',
        )
        expectEqual(groupEventsApi.isValidHttpUrl('javascript:alert(1)'), false, 'js url rejected')
        expectEqual(
          groupEventsApi.conflictReasonOf({ reason: 'AVAILABILITY_CHANGED' }),
          'AVAILABILITY_CHANGED',
          'extracts conflict reason',
        )

        let postCount = 0
        useFakeFetch((req) => {
          if (req.url.includes('/availability/common-times')) {
            return json(200, {
              success: true,
              data: {
                timezone: 'Asia/Ho_Chi_Minh',
                participantCount: 2,
                exactResults: [
                  {
                    date: '2026-12-03',
                    localTime: '09:00',
                    timeStatus: 'VALID',
                    occurrences: [
                      {
                        occurrence: 'FIRST',
                        startAt: '2026-12-03T02:00:00Z',
                        endAt: '2026-12-03T03:00:00Z',
                        participants: [
                          { userId: 1, status: 'AVAILABLE' },
                          { userId: 2, status: 'UNCONFIRMED' },
                        ],
                      },
                    ],
                  },
                ],
                alternativeClusters: [],
              },
            })
          }
          postCount += 1
          if (postCount === 1) {
            return json(409, {
              success: false,
              code: 'DATA_CONFLICT',
              message: 'Changed',
              data: { reason: 'PARTIAL_NOT_CONFIRMED' },
            })
          }
          return json(201, {
            success: true,
            data: {
              id: 55,
              groupId: 12,
              title: 'Sprint Sync',
              status: 'SCHEDULED',
              canManage: true,
              contentVisible: true,
            },
          })
        })

        const fresh = await groupEventsStore.refreshExactSlotAvailability(
          12,
          '2026-12-03T02:00:00Z',
          '2026-12-03T03:00:00Z',
          [1, 2],
          'Asia/Ho_Chi_Minh',
        )
        expectEqual(fresh?.length, 2, 'fresh availability for exact instant')

        const key = groupEventsApi.createIdempotencyKey()
        await expectApiError(
          groupEventsApi.createGroupEvent(12, {
            title: 'Sprint Sync',
            startAt: '2026-12-03T02:00:00Z',
            endAt: '2026-12-03T03:00:00Z',
            inviteeIds: [1, 2],
            expectedAvailability: fresh,
            idempotencyKey: key,
          }),
          409,
          'DATA_CONFLICT',
        )

        const created = await groupEventsApi.createGroupEvent(12, {
          title: 'Sprint Sync',
          startAt: '2026-12-03T02:00:00Z',
          endAt: '2026-12-03T03:00:00Z',
          inviteeIds: [1, 2],
          expectedAvailability: fresh,
          idempotencyKey: key,
          confirmPartial: true,
        })
        expectEqual(created.id, 55, 'created event with same idempotencyKey')
      },
    )

    await check(
      'T34b',
      'group events: leader manage/cancel and invitee inbox/respond with BUSY_CONFLICT privacy',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groupEventsStore } = await load(server)
        useFakeFetch((req) => {
          if (req.url === '/api/v1/groups/12/events?page=0&size=20') {
            return json(200, {
              success: true,
              data: {
                content: [{ id: 55, groupId: 12, title: 'Sprint Sync', status: 'SCHEDULED' }],
                page: 0,
                totalPages: 1,
                totalElements: 1,
              },
            })
          }
          if (req.url === '/api/v1/group-events/55/cancel') {
            return json(200, { success: true, data: { id: 55, groupId: 12, status: 'CANCELLED' } })
          }
          if (req.url === '/api/v1/group-events?page=0&size=20') {
            return json(200, {
              success: true,
              data: {
                content: [
                  {
                    id: 55,
                    groupId: 12,
                    title: 'Sprint Sync',
                    status: 'SCHEDULED',
                    myResponse: 'PENDING',
                  },
                ],
                page: 0,
                totalPages: 1,
                totalElements: 1,
              },
            })
          }
          if (req.url === '/api/v1/group-events/55/respond') {
            return json(409, {
              success: false,
              code: 'DATA_CONFLICT',
              message: 'Conflict',
              data: { reason: 'BUSY_CONFLICT' },
            })
          }
          return json(404, { success: false })
        })

        const closeManage = groupEventsStore.openGroupEventsManage(12)
        await settle()
        expectEqual(
          groupEventsStore.getGroupEventsManageSnapshot().items.length,
          1,
          'manage list loaded',
        )
        const cancelRes = await groupEventsStore.cancelEventInManage(55)
        expectEqual(cancelRes.status, 'ok', 'cancelled event')
        closeManage()

        const closeInbox = groupEventsStore.openGroupEventInbox()
        await settle()
        expectEqual(groupEventsStore.getGroupEventInboxSnapshot().items.length, 1, 'inbox loaded')
        const respRes = await groupEventsStore.respondInInbox(55, 'ACCEPT')
        expectEqual(respRes.status, 'error', 'BUSY_CONFLICT handled as error')
        expectEqual(respRes.reason, 'BUSY_CONFLICT', 'reason exposed')
        closeInbox()
      },
    )

    await check(
      'T34c',
      'group events: detail respects canManage/contentVisible and drops stale account switch response',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groupEventsStore, auth } = await load(server)
        const pendingA = deferred()
        const pendingB = deferred()
        useFakeFetch((req) => (req.auth === 'Bearer fake-a' ? pendingA.promise : pendingB.promise))

        const close = groupEventsStore.openGroupEventDetail(55)
        auth.setToken('fake-b')
        pendingA.release(
          json(200, {
            success: true,
            data: { id: 55, title: 'Old Account Event', canManage: false, contentVisible: false },
          }),
        )
        await settle()
        expectEqual(
          groupEventsStore.getGroupEventDetailSnapshot().status,
          'loading',
          'old account detail response dropped while new account loads',
        )
        pendingB.release(
          json(200, {
            success: true,
            data: { id: 55, title: 'New Account Event', canManage: true, contentVisible: true },
          }),
        )
        await settle()
        const snap = groupEventsStore.getGroupEventDetailSnapshot()
        expectEqual(snap.event?.title, 'New Account Event', 'new account detail loaded')
        expectEqual(snap.event?.canManage, true, 'canManage preserved')
        expectEqual(snap.event?.contentVisible, true, 'contentVisible preserved')
        close()
      },
    )

    await check(
      'T34d',
      'notifications: GROUP_EVENT_* link to /groups/events/{id} and preserve existing links',
      async () => {
        reset()
        const { notificationsApi } = await load(server)
        expectEqual(
          notificationsApi.notificationLink('GROUP_EVENT_INVITED', {
            referenceType: 'GROUP_EVENT',
            referenceId: 55,
          }),
          '/groups/events/55',
          'GROUP_EVENT_INVITED link',
        )
        expectEqual(
          notificationsApi.notificationLink('GROUP_EVENT_RESPONDED', {
            referenceType: 'GROUP_EVENT',
            referenceId: 55,
          }),
          '/groups/events/55',
          'GROUP_EVENT_RESPONDED link',
        )
        expectEqual(
          notificationsApi.notificationLink('GROUP_EVENT_CANCELLED', {
            referenceType: 'GROUP_EVENT',
            referenceId: 55,
          }),
          '/groups/events/55',
          'GROUP_EVENT_CANCELLED link',
        )
        expectEqual(
          notificationsApi.notificationLink('SCHEDULE_PROPOSAL_READY'),
          '/schedule',
          'preserves SCHEDULE_PROPOSAL_READY',
        )
      },
    )

    await check(
      'T34e',
      'calendar: parses groupEvents, builds distinct groupEvent items, and isolates account switch',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi, calendarTime, auth } = await load(server)
        useFakeFetch(() =>
          json(200, {
            success: true,
            data: {
              timezone: 'Asia/Ho_Chi_Minh',
              sessions: [],
              fixedEvents: [],
              groupEvents: [
                {
                  eventId: 55,
                  groupId: 12,
                  title: 'Sprint Sync',
                  startAt: '2026-12-03T02:00:00Z',
                  endAt: '2026-12-03T03:00:00Z',
                },
              ],
              conflicts: [],
            },
          }),
        )
        const cal = await scheduleApi.scheduleApi.getCalendar(
          '2026-11-30T00:00:00Z',
          '2026-12-07T00:00:00Z',
        )
        expectEqual(cal.groupEvents.length, 1, 'parsed groupEvents')
        const items = calendarTime.buildItems(cal.fixedEvents, cal.sessions, cal.groupEvents)
        expectEqual(items.length, 1, 'one calendar item')
        expectEqual(items[0].kind, 'groupEvent', 'distinct groupEvent kind')

        const pendingCal = deferred()
        useFakeFetch(() => pendingCal.promise)
        let latestState = scheduleApi.INITIAL_SCHEDULE_STATE
        const ctrl = scheduleApi.createScheduleController((s) => {
          latestState = s
        })
        ctrl.setRange('2026-11-30T00:00:00Z', '2026-12-07T00:00:00Z', 'Asia/Ho_Chi_Minh')
        auth.setToken('fake-b')
        ctrl.syncWithStorage()
        pendingCal.release(
          json(200, {
            success: true,
            data: {
              timezone: 'Asia/Ho_Chi_Minh',
              sessions: [],
              fixedEvents: [],
              groupEvents: [
                {
                  eventId: 99,
                  groupId: 1,
                  title: 'Old Account Group Event',
                  startAt: '2026-12-03T02:00:00Z',
                  endAt: '2026-12-03T03:00:00Z',
                },
              ],
              conflicts: [],
            },
          }),
        )
        await settle()
        expectEqual(
          latestState.calendar.status,
          'loading',
          'account switch drops old groupEvents and reloads',
        )
      },
    )

    await check(
      'T34f',
      'group events: groupId-filtered personal list, unfiltered inbox preserved, empty 200, and group/account isolation',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groupEventsStore } = await load(server)
        const pendingG12 = deferred()
        const pendingG13 = deferred()
        useFakeFetch((req) => {
          if (req.url === '/api/v1/group-events?page=0&size=20&groupId=12') {
            return pendingG12.promise
          }
          if (req.url === '/api/v1/group-events?page=0&size=20&groupId=13') {
            return pendingG13.promise
          }
          if (req.url === '/api/v1/group-events?page=0&size=20') {
            return json(200, {
              success: true,
              data: {
                content: [
                  {
                    id: 71,
                    groupId: 99,
                    title: 'Unfiltered Inbox Event',
                    status: 'SCHEDULED',
                    myResponse: 'PENDING',
                  },
                ],
                page: 0,
                totalPages: 1,
                totalElements: 1,
              },
            })
          }
          if (req.url === '/api/v1/group-events/88/respond') {
            return json(200, {
              success: true,
              data: {
                id: 88,
                groupId: 13,
                title: 'Group 13 Event',
                status: 'SCHEDULED',
                myResponse: 'ACCEPTED',
              },
            })
          }
          return json(404, { success: false })
        })

        // 1. Unfiltered inbox is preserved.
        const closeInbox = groupEventsStore.openGroupEventInbox()
        await settle()
        expectEqual(
          groupEventsStore.getGroupEventInboxSnapshot().items[0]?.id,
          71,
          'unfiltered inbox query preserved',
        )
        closeInbox()

        // 2. Group-scoped list sends groupId=12, then switching to group 13 drops late group 12 response.
        const closeG12 = groupEventsStore.openMyGroupEventsInGroup(12)
        const closeG13 = groupEventsStore.openMyGroupEventsInGroup(13)
        pendingG12.release(
          json(200, {
            success: true,
            data: {
              content: [{ id: 120, groupId: 12, title: 'Old Group 12 Event', status: 'SCHEDULED' }],
              page: 0,
              totalPages: 1,
              totalElements: 1,
            },
          }),
        )
        await settle()
        expectEqual(
          groupEventsStore.getMyGroupEventsInGroupSnapshot().status,
          'loading',
          'late group 12 response dropped after switching to group 13',
        )

        // 3. Empty 200 renders normal ready empty state.
        pendingG13.release(
          json(200, {
            success: true,
            data: { content: [], page: 0, totalPages: 0, totalElements: 0 },
          }),
        )
        await settle()
        const emptySnap = groupEventsStore.getMyGroupEventsInGroupSnapshot()
        expectEqual(emptySnap.status, 'ready', 'empty 200 is ready state')
        expectEqual(emptySnap.items.length, 0, 'empty items')

        // 4. Account switch drops late group 13 response.
        const pendingSwitch = deferred()
        const pendingAccountB = deferred()
        useFakeFetch((req) =>
          req.auth === 'Bearer fake-a' ? pendingSwitch.promise : pendingAccountB.promise,
        )
        groupEventsStore.loadMyGroupEventsInGroupPage(0)
        const { auth } = await load(server)
        auth.setToken('fake-b')
        pendingSwitch.release(
          json(200, {
            success: true,
            data: {
              content: [{ id: 88, groupId: 13, title: 'Account A Event', status: 'SCHEDULED' }],
              page: 0,
              totalPages: 1,
              totalElements: 1,
            },
          }),
        )
        await settle()
        expectEqual(
          groupEventsStore.getMyGroupEventsInGroupSnapshot().items.length,
          0,
          'late account A response dropped after account switch',
        )

        closeG12()
        closeG13()
      },
    )

    // ---------- T35: E1 + E2 manual scheduling, events & custom recurrence, alternatives & selective Confirm ----------
    await check(
      'T35a',
      'manual scheduling: exact payloads, advisory warnings, calendar refresh, and range validation',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi, calendarTime } = await load(server)
        const now = Date.parse('2026-12-03T08:00:00Z')
        expectEqual(
          calendarTime.validateManualRange('2026-12-03T10:00:00Z', '2026-12-03T09:00:00Z', HCM, now)
            .issue,
          'reversed',
          'reversed range',
        )
        expectEqual(
          calendarTime.validateManualRange('2026-12-03T07:00:00Z', '2026-12-03T09:00:00Z', HCM, now)
            .issue,
          'past',
          'past range',
        )
        expectEqual(
          calendarTime.validateManualRange(
            '2026-12-03T16:00:00Z', // 23:00 HCM
            '2026-12-03T18:00:00Z', // 01:00 next day HCM
            HCM,
            now,
          ).issue,
          'cross-day',
          'cross-day range in account zone',
        )
        expectEqual(
          calendarTime.validateManualRange('2026-12-03T09:00:00Z', '2026-12-03T10:00:00Z', HCM, now)
            .ok,
          true,
          'valid future same-day range',
        )

        useFakeFetch((req) => {
          if (
            req.url.endsWith(
              '/calendar?start=2026-12-03T00%3A00%3A00Z&end=2026-12-04T00%3A00%3A00Z',
            )
          ) {
            return json(200, {
              success: true,
              data: {
                start: '2026-12-03T00:00:00Z',
                end: '2026-12-04T00:00:00Z',
                timezone: HCM,
                sessions: [],
                fixedEvents: [],
                groupEvents: [],
                conflicts: [],
              },
            })
          }
          if (req.url.endsWith('/schedules/sessions') && req.method === 'POST') {
            return json(201, {
              success: true,
              data: {
                session: {
                  sessionId: 501,
                  taskId: 11,
                  taskTitle: 'Task 11',
                  startAt: '2026-12-04T02:00:00Z',
                  endAt: '2026-12-04T03:00:00Z',
                  status: 'CONFIRMED',
                  version: 0,
                  source: 'MANUAL',
                  manualIntent: true,
                  assignmentId: null,
                },
                warnings: [
                  { code: 'SESSION_OVERLAP', message: 'Overlaps session #10' },
                  { code: 'OUTSIDE_AVAILABILITY', message: 'Outside availability' },
                  { code: 'DEADLINE_EXCEEDED', message: 'Past deadline' },
                  { code: 'DURATION_EXCEEDED', message: 'Exceeds remaining estimate' },
                ],
                remainingAutoMinutes: 0,
              },
            })
          }
          if (req.url.endsWith('/schedules/manual-tasks') && req.method === 'POST') {
            return json(201, {
              success: true,
              data: {
                session: {
                  sessionId: 502,
                  taskId: 99,
                  taskTitle: 'Atomic Task',
                  startAt: '2026-12-04T04:00:00Z',
                  endAt: '2026-12-04T05:00:00Z',
                  status: 'CONFIRMED',
                  version: 0,
                  source: 'MANUAL',
                  manualIntent: true,
                  assignmentId: null,
                },
                warnings: [],
                remainingAutoMinutes: 0,
              },
            })
          }
          return json(404, { success: false, message: 'Not found' })
        })

        let latestState = null
        const ctrl = scheduleApi.createScheduleController((s) => {
          latestState = s
        })
        await ctrl.setRange('2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z', HCM)
        calls.length = 0

        const placeRes = await ctrl.placeManualSession({
          taskId: 11,
          startAt: '2026-12-04T02:00:00Z',
          endAt: '2026-12-04T03:00:00Z',
        })
        await settle()
        expectEqual(placeRes.ok, true, 'placeManualSession succeeded')
        expectEqual(placeRes.data.warnings.length, 4, 'all 4 advisory warnings preserved')
        expectEqual(latestState.manualWarnings.length, 4, 'warnings stored on state')
        expectEqual(
          calls.some((c) => c.url.includes('/calendar?')),
          true,
          'calendar refreshed after manual place',
        )

        const atomicRes = await ctrl.createManualTaskWithSession({
          task: {
            title: 'Atomic Task',
            description: '',
            deadline: null,
            priority: 'HIGH',
            category: 'WORK',
            estimatedDurationMinutes: 60,
          },
          startAt: '2026-12-04T04:00:00Z',
          endAt: '2026-12-04T05:00:00Z',
        })
        await settle()
        expectEqual(atomicRes.ok, true, 'createManualTaskWithSession succeeded')
        expectEqual(
          calls.find((c) => c.url.endsWith('/schedules/manual-tasks'))?.body,
          JSON.stringify({
            task: {
              title: 'Atomic Task',
              description: '',
              deadline: null,
              priority: 'HIGH',
              category: 'WORK',
              estimatedDurationMinutes: 60,
            },
            startAt: '2026-12-04T04:00:00Z',
            endAt: '2026-12-04T05:00:00Z',
          }),
          'exact manual-tasks payload',
        )
      },
    )

    await check(
      'T35b',
      'moveConfirmedSession: sends PATCH with version, refreshes and requires explicit retry on STALE_VERSION',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi } = await load(server)
        useFakeFetch((req) => {
          if (req.url.includes('/calendar?')) {
            return json(200, {
              success: true,
              data: {
                start: '2026-12-03T00:00:00Z',
                end: '2026-12-04T00:00:00Z',
                timezone: HCM,
                sessions: [],
                fixedEvents: [],
                groupEvents: [],
                conflicts: [],
              },
            })
          }
          if (req.url.endsWith('/schedules/sessions/77') && req.method === 'PATCH') {
            return json(409, {
              success: false,
              code: 'STALE_VERSION',
              message: 'Version mismatch',
            })
          }
          return json(404, { success: false })
        })

        const ctrl = scheduleApi.createScheduleController(() => {})
        await ctrl.setRange('2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z', HCM)
        calls.length = 0

        const res = await ctrl.moveConfirmedSession(77, {
          startAt: '2026-12-04T03:00:00Z',
          endAt: '2026-12-04T04:00:00Z',
          version: 3,
        })
        await settle()
        expectEqual(res.ok, false, 'stale move failed')
        expectEqual(res.staleVersion, true, 'flagged as staleVersion')
        expectEqual(calls.filter((c) => c.method === 'PATCH').length, 1, 'never auto-retried PATCH')
        expectEqual(
          calls.find((c) => c.method === 'PATCH')?.body,
          JSON.stringify({
            startAt: '2026-12-04T03:00:00Z',
            endAt: '2026-12-04T04:00:00Z',
            version: 3,
          }),
          'exact PATCH payload with version',
        )
        expectEqual(
          calls.some((c) => c.url.includes('/calendar?')),
          true,
          'calendar refreshed after STALE_VERSION',
        )
      },
    )

    await check(
      'T35c',
      'calendar layout: side-by-side lanes for overlapping items & CUSTOM fixedEvent parsing',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi, calendarTime } = await load(server)
        useFakeFetch(() =>
          json(200, {
            success: true,
            data: {
              start: '2026-12-04T00:00:00Z',
              end: '2026-12-05T00:00:00Z',
              timezone: HCM,
              sessions: [
                {
                  sessionId: 1,
                  taskId: 10,
                  taskTitle: 'A',
                  startAt: '2026-12-04T02:00:00Z',
                  endAt: '2026-12-04T03:00:00Z',
                  status: 'CONFIRMED',
                  version: 1,
                },
                {
                  sessionId: 2,
                  taskId: 11,
                  taskTitle: 'B',
                  startAt: '2026-12-04T02:30:00Z',
                  endAt: '2026-12-04T03:30:00Z',
                  status: 'CONFIRMED',
                  version: 1,
                },
              ],
              fixedEvents: [
                {
                  fixedEventId: 8,
                  title: 'Standup',
                  recurrenceType: 'CUSTOM',
                  startAt: '2026-12-04T02:00:00Z',
                  endAt: '2026-12-04T02:45:00Z',
                  occurrenceKey: '2026-12-04T09:00:00+07:00',
                  location: 'Room A',
                  url: 'https://meet.example.com/1',
                },
              ],
              groupEvents: [],
              conflicts: [],
            },
          }),
        )

        const cal = await scheduleApi.scheduleApi.getCalendar(
          '2026-12-04T00:00:00Z',
          '2026-12-05T00:00:00Z',
        )
        expectEqual(cal.fixedEvents.length, 1, 'CUSTOM fixed event parsed')
        expectEqual(
          cal.fixedEvents[0].occurrenceKey,
          '2026-12-04T09:00:00+07:00',
          'occurrenceKey preserved',
        )
        const items = calendarTime.buildItems(cal.fixedEvents, cal.sessions, cal.groupEvents)
        const layouts = calendarTime.buildDayLayouts(items, ['2026-12-04'], HCM)
        expectEqual(layouts[0].slices.length, 3, '3 overlapping slices')
        expectEqual(layouts[0].slices[0].laneCount, 3, '3 side-by-side lanes')
        const lanes = new Set(layouts[0].slices.map((s) => s.lane))
        expectEqual(lanes.size, 3, 'each overlapping item gets its own lane')
      },
    )

    await check(
      'T35d',
      'events & custom recurrence: preview, scoped edit/delete with occurrenceKey, droppedExceptions & pastSeriesId',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const availabilityApi = await server.ssrLoadModule(
          '/src/features/availability/api/availabilityApi.ts',
        )
        useFakeFetch((req) => {
          if (req.url.includes('/fixed-events/preview') && req.method === 'POST') {
            return json(200, {
              success: true,
              data: {
                occurrences: [
                  {
                    occurrenceKey: '2026-12-07T09:00:00+07:00',
                    startAt: '2026-12-07T02:00:00Z',
                    endAt: '2026-12-07T03:00:00Z',
                  },
                ],
                truncated: false,
                droppedExceptions: 2,
              },
            })
          }
          if (req.url.endsWith('/fixed-events/42') && req.method === 'PUT') {
            return json(200, {
              success: true,
              data: {
                id: 42,
                title: 'Updated Series',
                note: null,
                recurrenceType: 'CUSTOM',
                dayOfWeek: null,
                startTime: null,
                endTime: null,
                startAt: '2026-12-07T02:00:00Z',
                endAt: '2026-12-07T03:00:00Z',
                effectiveFrom: null,
                effectiveUntil: null,
                warnings: ['EVENT_OVERLAP'],
                createdAt: '2026-12-01T00:00:00Z',
                updatedAt: '2026-12-03T00:00:00Z',
                timeZone: HCM,
                location: 'Zoom',
                url: 'https://zoom.us/j/123',
                droppedExceptions: 2,
                pastSeriesId: 41,
                overlapCheck: {
                  checkedFrom: '2026-12-03T00:00:00Z',
                  checkedUntil: '2027-03-03T00:00:00Z',
                  overlappingOccurrences: 1,
                },
              },
            })
          }
          if (req.url.includes('/fixed-events/42?scope=THIS_ONLY') && req.method === 'DELETE') {
            return new Response(null, { status: 204 })
          }
          return json(404, { success: false })
        })

        const payload = {
          title: 'Updated Series',
          note: null,
          recurrenceType: 'CUSTOM',
          dayOfWeek: null,
          startTime: null,
          endTime: null,
          startAt: '2026-12-07T02:00:00Z',
          endAt: '2026-12-07T03:00:00Z',
          effectiveFrom: null,
          effectiveUntil: null,
          timeZone: HCM,
          location: 'Zoom',
          url: 'https://zoom.us/j/123',
          rule: { unit: 'WEEK', interval: 1, weekdays: [1, 3], endMode: 'COUNT', count: 5 },
          scope: 'THIS_AND_FOLLOWING',
          occurrenceKey: '2026-12-07T09:00:00+07:00',
        }

        const preview = await availabilityApi.previewFixedEvent(payload, {
          fixedEventId: 42,
          limit: 10,
        })
        expectEqual(preview.droppedExceptions, 2, 'preview reports droppedExceptions')
        expectEqual(
          preview.occurrences[0].occurrenceKey,
          '2026-12-07T09:00:00+07:00',
          'preview returns occurrenceKey',
        )

        const saved = await availabilityApi.updateFixedEvent(42, payload)
        expectEqual(saved.pastSeriesId, 41, 'pastSeriesId returned')
        expectEqual(saved.overlapCheck?.overlappingOccurrences, 1, 'overlapCheck returned')

        await availabilityApi.deleteFixedEvent(42, {
          scope: 'THIS_ONLY',
          occurrenceKey: '2026-12-07T09:00:00+07:00',
        })
        expectEqual(
          calls[2].url.endsWith(
            '/fixed-events/42?scope=THIS_ONLY&occurrenceKey=2026-12-07T09%3A00%3A00%2B07%3A00',
          ),
          true,
          'scoped delete query params',
        )
      },
    )

    await check(
      'T35e',
      'alternatives & selective Confirm: confirm-preview, exact sessionIds, replacements, and empty guard',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi } = await load(server)
        const batch = {
          proposalId: 300,
          version: 4,
          status: 'PROPOSED',
          horizonStart: '2026-12-04T00:00:00Z',
          horizonEnd: '2026-12-11T00:00:00Z',
          sessions: [
            {
              sessionId: 101,
              taskId: 5,
              taskTitle: 'Task 5',
              startAt: '2026-12-04T02:00:00Z',
              endAt: '2026-12-04T03:00:00Z',
              status: 'PROPOSED',
              version: 0,
            },
            {
              sessionId: 102,
              taskId: 6,
              taskTitle: 'Task 6',
              startAt: '2026-12-04T04:00:00Z',
              endAt: '2026-12-04T05:00:00Z',
              status: 'PROPOSED',
              version: 0,
            },
          ],
          unscheduledTasks: [],
          createdAt: '2026-12-03T00:00:00Z',
          confirmedAt: null,
        }

        useFakeFetch((req) => {
          if (req.url.includes('/calendar?')) {
            return json(200, {
              success: true,
              data: {
                start: '2026-12-04T00:00:00Z',
                end: '2026-12-11T00:00:00Z',
                timezone: HCM,
                sessions: [],
                fixedEvents: [],
                groupEvents: [],
                conflicts: [],
              },
            })
          }
          if (req.url.endsWith('/schedules/generate'))
            return json(200, { success: true, data: batch })
          if (req.url.endsWith('/schedules/alternatives')) {
            return json(200, {
              success: true,
              data: {
                alternatives: [],
                searchedFrom: '2026-12-04T00:00:00Z',
                searchedUntil: '2026-12-11T00:00:00Z',
                noSlotReason: 'NO_FREE_SLOT',
              },
            })
          }
          if (req.url.endsWith('/schedules/300/confirm-preview')) {
            return json(200, {
              success: true,
              data: {
                proposalId: 300,
                version: 4,
                valid: true,
                selected: [batch.sessions[0]],
                replacements: [
                  {
                    sessionId: 88,
                    taskId: 5,
                    oldStartAt: '2026-12-05T02:00:00Z',
                    oldEndAt: '2026-12-05T03:00:00Z',
                    replacedBySessionId: 101,
                    newStartAt: '2026-12-04T02:00:00Z',
                    newEndAt: '2026-12-04T03:00:00Z',
                  },
                ],
                unselected: [batch.sessions[1]],
                conflicts: [],
              },
            })
          }
          if (req.url.endsWith('/schedules/300/confirm')) {
            return json(200, {
              success: true,
              data: { ...batch, status: 'CONFIRMED', version: 5 },
            })
          }
          return json(404, { success: false })
        })

        const alt = await scheduleApi.scheduleApi.findAlternatives({
          taskId: 5,
          durationMinutes: 60,
          excludeSessionId: 101,
        })
        expectEqual(alt.noSlotReason, 'NO_FREE_SLOT', 'noSlotReason returned')

        let state = null
        const ctrl = scheduleApi.createScheduleController((s) => {
          state = s
        })
        await ctrl.setRange('2026-12-04T00:00:00Z', '2026-12-11T00:00:00Z', HCM)
        await ctrl.generate({
          windowStart: '2026-12-04T00:00:00Z',
          windowEnd: '2026-12-11T00:00:00Z',
        })
        expectEqual(
          state.selectedSessionIds.join(','),
          '101,102',
          'all draft sessions selected initially',
        )

        ctrl.toggleDraftSessionSelection(102)
        expectEqual(state.selectedSessionIds.join(','), '101', 'unselected 102')
        ctrl.setReplacement(101, { sessionId: 88, version: 2 })

        const preview = await ctrl.refreshConfirmPreview()
        expectEqual(preview.replacements.length, 1, 'confirm-preview shows old-to-new replacement')
        expectEqual(preview.unselected.length, 1, 'confirm-preview shows unselected session')

        calls.length = 0
        await ctrl.confirm()
        await settle()
        const confirmCall = calls.find((c) => c.url.endsWith('/schedules/300/confirm'))
        expectEqual(
          confirmCall?.body,
          JSON.stringify({
            version: 4,
            sessionIds: [101],
            replacements: [
              { proposedSessionId: 101, replacesSessionId: 88, replacesSessionVersion: 2 },
            ],
          }),
          'exact selective Confirm payload',
        )

        // Empty selection must never send POST /confirm
        await ctrl.generate({
          windowStart: '2026-12-04T00:00:00Z',
          windowEnd: '2026-12-11T00:00:00Z',
        })
        ctrl.setSelectedSessionIds([])
        calls.length = 0
        const emptyOk = await ctrl.confirm()
        expectEqual(emptyOk, false, 'empty selection rejected locally')
        expectEqual(
          calls.some((c) => c.url.endsWith('/confirm')),
          false,
          'no confirm request sent when selection is empty',
        )
      },
    )

    await check(
      'T35f',
      'account isolation: token switch drops in-flight confirm-preview and manual place responses',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi, auth } = await load(server)
        const pendingPreview = deferred()
        const pendingPlace = deferred()
        useFakeFetch((req) => {
          if (req.url.includes('/calendar?')) {
            return json(200, {
              success: true,
              data: {
                start: '2026-12-04T00:00:00Z',
                end: '2026-12-11T00:00:00Z',
                timezone: HCM,
                sessions: [],
                fixedEvents: [],
                groupEvents: [],
                conflicts: [],
              },
            })
          }
          if (req.url.endsWith('/schedules/generate')) {
            return json(200, {
              success: true,
              data: {
                proposalId: 400,
                version: 1,
                status: 'PROPOSED',
                horizonStart: '2026-12-04T00:00:00Z',
                horizonEnd: '2026-12-11T00:00:00Z',
                sessions: [
                  {
                    sessionId: 201,
                    taskId: 9,
                    taskTitle: 'T9',
                    startAt: '2026-12-04T02:00:00Z',
                    endAt: '2026-12-04T03:00:00Z',
                    status: 'PROPOSED',
                    version: 0,
                  },
                ],
                unscheduledTasks: [],
                createdAt: '2026-12-03T00:00:00Z',
                confirmedAt: null,
              },
            })
          }
          if (req.url.endsWith('/confirm-preview')) return pendingPreview.promise
          if (req.url.endsWith('/schedules/sessions')) return pendingPlace.promise
          return json(404, { success: false })
        })

        let state = null
        const ctrl = scheduleApi.createScheduleController((s) => {
          state = s
        })
        await ctrl.setRange('2026-12-04T00:00:00Z', '2026-12-11T00:00:00Z', HCM)
        await ctrl.generate({
          windowStart: '2026-12-04T00:00:00Z',
          windowEnd: '2026-12-11T00:00:00Z',
        })

        const p1 = ctrl.refreshConfirmPreview()
        const p2 = ctrl.placeManualSession({
          taskId: 9,
          startAt: '2026-12-04T05:00:00Z',
          endAt: '2026-12-04T06:00:00Z',
        })
        auth.setToken('fake-b')
        ctrl.syncWithStorage()

        pendingPreview.release(
          json(200, {
            success: true,
            data: {
              proposalId: 400,
              version: 1,
              valid: true,
              selected: [],
              replacements: [],
              unselected: [],
              conflicts: [],
            },
          }),
        )
        pendingPlace.release(
          json(201, {
            success: true,
            data: {
              session: {
                sessionId: 999,
                taskId: 9,
                taskTitle: 'T9',
                startAt: '2026-12-04T05:00:00Z',
                endAt: '2026-12-04T06:00:00Z',
                status: 'CONFIRMED',
                version: 0,
                source: 'MANUAL',
                manualIntent: true,
                assignmentId: null,
              },
              warnings: [{ code: 'SESSION_OVERLAP', message: 'Overlap' }],
              remainingAutoMinutes: 0,
            },
          }),
        )
        const [res1, res2] = await Promise.all([p1, p2])
        expectEqual(res1, null, 'late confirm-preview dropped after account switch')
        expectEqual(res2.ok, false, 'late manual place rejected after account switch')
        expectEqual(state.confirmPreview, null, 'account B confirmPreview stays null')
        expectEqual(state.manualWarnings.length, 0, 'account B manualWarnings stays empty')
      },
    )

    // ---------- T35: E1 + E2 manual scheduling, events & custom recurrence, alternatives & selective Confirm ----------
    await check(
      'T35a',
      'manual scheduling: exact payloads, advisory warnings, calendar refresh, and range validation',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi, calendarTime } = await load(server)
        const now = Date.parse('2026-12-03T08:00:00Z')
        expectEqual(
          calendarTime.validateManualRange('2026-12-03T10:00:00Z', '2026-12-03T09:00:00Z', HCM, now)
            .issue,
          'reversed',
          'reversed range',
        )
        expectEqual(
          calendarTime.validateManualRange('2026-12-03T07:00:00Z', '2026-12-03T09:00:00Z', HCM, now)
            .issue,
          'past',
          'past range',
        )
        expectEqual(
          calendarTime.validateManualRange(
            '2026-12-03T16:00:00Z', // 23:00 HCM
            '2026-12-03T18:00:00Z', // 01:00 next day HCM
            HCM,
            now,
          ).issue,
          'cross-day',
          'cross-day range in account zone',
        )
        expectEqual(
          calendarTime.validateManualRange('2026-12-03T09:00:00Z', '2026-12-03T10:00:00Z', HCM, now)
            .ok,
          true,
          'valid future same-day range',
        )

        useFakeFetch((req) => {
          if (
            req.url.endsWith(
              '/calendar?start=2026-12-03T00%3A00%3A00Z&end=2026-12-04T00%3A00%3A00Z',
            )
          ) {
            return json(200, {
              success: true,
              data: {
                start: '2026-12-03T00:00:00Z',
                end: '2026-12-04T00:00:00Z',
                timezone: HCM,
                sessions: [],
                fixedEvents: [],
                groupEvents: [],
                conflicts: [],
              },
            })
          }
          if (req.url.endsWith('/schedules/sessions') && req.method === 'POST') {
            return json(201, {
              success: true,
              data: {
                session: {
                  sessionId: 501,
                  taskId: 11,
                  taskTitle: 'Task 11',
                  startAt: '2026-12-04T02:00:00Z',
                  endAt: '2026-12-04T03:00:00Z',
                  status: 'CONFIRMED',
                  version: 0,
                  source: 'MANUAL',
                  manualIntent: true,
                  assignmentId: null,
                },
                warnings: [
                  { code: 'SESSION_OVERLAP', message: 'Overlaps session #10' },
                  { code: 'OUTSIDE_AVAILABILITY', message: 'Outside availability' },
                  { code: 'DEADLINE_EXCEEDED', message: 'Past deadline' },
                  { code: 'DURATION_EXCEEDED', message: 'Exceeds remaining estimate' },
                ],
                remainingAutoMinutes: 0,
              },
            })
          }
          if (req.url.endsWith('/schedules/manual-tasks') && req.method === 'POST') {
            return json(201, {
              success: true,
              data: {
                session: {
                  sessionId: 502,
                  taskId: 99,
                  taskTitle: 'Atomic Task',
                  startAt: '2026-12-04T04:00:00Z',
                  endAt: '2026-12-04T05:00:00Z',
                  status: 'CONFIRMED',
                  version: 0,
                  source: 'MANUAL',
                  manualIntent: true,
                  assignmentId: null,
                },
                warnings: [],
                remainingAutoMinutes: 0,
              },
            })
          }
          return json(404, { success: false, message: 'Not found' })
        })

        let latestState = null
        const ctrl = scheduleApi.createScheduleController((s) => {
          latestState = s
        })
        await ctrl.setRange('2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z', HCM)
        calls.length = 0

        const placeRes = await ctrl.placeManualSession({
          taskId: 11,
          startAt: '2026-12-04T02:00:00Z',
          endAt: '2026-12-04T03:00:00Z',
        })
        await settle()
        expectEqual(placeRes.ok, true, 'placeManualSession succeeded')
        expectEqual(placeRes.data.warnings.length, 4, 'all 4 advisory warnings preserved')
        expectEqual(latestState.manualWarnings.length, 4, 'warnings stored on state')
        expectEqual(
          calls.some((c) => c.url.includes('/calendar?')),
          true,
          'calendar refreshed after manual place',
        )

        const atomicRes = await ctrl.createManualTaskWithSession({
          task: {
            title: 'Atomic Task',
            description: '',
            deadline: null,
            priority: 'HIGH',
            category: 'WORK',
            estimatedDurationMinutes: 60,
          },
          startAt: '2026-12-04T04:00:00Z',
          endAt: '2026-12-04T05:00:00Z',
        })
        await settle()
        expectEqual(atomicRes.ok, true, 'createManualTaskWithSession succeeded')
        expectEqual(
          calls.find((c) => c.url.endsWith('/schedules/manual-tasks'))?.body,
          JSON.stringify({
            task: {
              title: 'Atomic Task',
              description: '',
              deadline: null,
              priority: 'HIGH',
              category: 'WORK',
              estimatedDurationMinutes: 60,
            },
            startAt: '2026-12-04T04:00:00Z',
            endAt: '2026-12-04T05:00:00Z',
          }),
          'exact manual-tasks payload',
        )
      },
    )

    await check(
      'T35b',
      'moveConfirmedSession: sends PATCH with version, refreshes and requires explicit retry on STALE_VERSION',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi } = await load(server)
        useFakeFetch((req) => {
          if (req.url.includes('/calendar?')) {
            return json(200, {
              success: true,
              data: {
                start: '2026-12-03T00:00:00Z',
                end: '2026-12-04T00:00:00Z',
                timezone: HCM,
                sessions: [],
                fixedEvents: [],
                groupEvents: [],
                conflicts: [],
              },
            })
          }
          if (req.url.endsWith('/schedules/sessions/77') && req.method === 'PATCH') {
            return json(409, {
              success: false,
              code: 'STALE_VERSION',
              message: 'Version mismatch',
            })
          }
          return json(404, { success: false })
        })

        const ctrl = scheduleApi.createScheduleController(() => {})
        await ctrl.setRange('2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z', HCM)
        calls.length = 0

        const res = await ctrl.moveConfirmedSession(77, {
          startAt: '2026-12-04T03:00:00Z',
          endAt: '2026-12-04T04:00:00Z',
          version: 3,
        })
        await settle()
        expectEqual(res.ok, false, 'stale move failed')
        expectEqual(res.staleVersion, true, 'flagged as staleVersion')
        expectEqual(calls.filter((c) => c.method === 'PATCH').length, 1, 'never auto-retried PATCH')
        expectEqual(
          calls.find((c) => c.method === 'PATCH')?.body,
          JSON.stringify({
            startAt: '2026-12-04T03:00:00Z',
            endAt: '2026-12-04T04:00:00Z',
            version: 3,
          }),
          'exact PATCH payload with version',
        )
        expectEqual(
          calls.some((c) => c.url.includes('/calendar?')),
          true,
          'calendar refreshed after STALE_VERSION',
        )
      },
    )

    await check(
      'T35c',
      'calendar layout: side-by-side lanes for overlapping items & CUSTOM fixedEvent parsing',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi, calendarTime } = await load(server)
        useFakeFetch(() =>
          json(200, {
            success: true,
            data: {
              start: '2026-12-04T00:00:00Z',
              end: '2026-12-05T00:00:00Z',
              timezone: HCM,
              sessions: [
                {
                  sessionId: 1,
                  taskId: 10,
                  taskTitle: 'A',
                  startAt: '2026-12-04T02:00:00Z',
                  endAt: '2026-12-04T03:00:00Z',
                  status: 'CONFIRMED',
                  version: 1,
                },
                {
                  sessionId: 2,
                  taskId: 11,
                  taskTitle: 'B',
                  startAt: '2026-12-04T02:30:00Z',
                  endAt: '2026-12-04T03:30:00Z',
                  status: 'CONFIRMED',
                  version: 1,
                },
              ],
              fixedEvents: [
                {
                  fixedEventId: 8,
                  title: 'Standup',
                  recurrenceType: 'CUSTOM',
                  startAt: '2026-12-04T02:00:00Z',
                  endAt: '2026-12-04T02:45:00Z',
                  occurrenceKey: '2026-12-04T09:00:00+07:00',
                  location: 'Room A',
                  url: 'https://meet.example.com/1',
                },
              ],
              groupEvents: [],
              conflicts: [],
            },
          }),
        )

        const cal = await scheduleApi.scheduleApi.getCalendar(
          '2026-12-04T00:00:00Z',
          '2026-12-05T00:00:00Z',
        )
        expectEqual(cal.fixedEvents.length, 1, 'CUSTOM fixed event parsed')
        expectEqual(
          cal.fixedEvents[0].occurrenceKey,
          '2026-12-04T09:00:00+07:00',
          'occurrenceKey preserved',
        )
        const items = calendarTime.buildItems(cal.fixedEvents, cal.sessions, cal.groupEvents)
        const layouts = calendarTime.buildDayLayouts(items, ['2026-12-04'], HCM)
        expectEqual(layouts[0].slices.length, 3, '3 overlapping slices')
        expectEqual(layouts[0].slices[0].laneCount, 3, '3 side-by-side lanes')
        const lanes = new Set(layouts[0].slices.map((s) => s.lane))
        expectEqual(lanes.size, 3, 'each overlapping item gets its own lane')
      },
    )

    await check(
      'T35d',
      'events & custom recurrence: preview, scoped edit/delete with occurrenceKey, droppedExceptions & pastSeriesId',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const availabilityApi = await server.ssrLoadModule(
          '/src/features/availability/api/availabilityApi.ts',
        )
        useFakeFetch((req) => {
          if (req.url.includes('/fixed-events/preview') && req.method === 'POST') {
            return json(200, {
              success: true,
              data: {
                occurrences: [
                  {
                    occurrenceKey: '2026-12-07T09:00:00+07:00',
                    startAt: '2026-12-07T02:00:00Z',
                    endAt: '2026-12-07T03:00:00Z',
                  },
                ],
                truncated: false,
                droppedExceptions: 2,
              },
            })
          }
          if (req.url.endsWith('/fixed-events/42') && req.method === 'PUT') {
            return json(200, {
              success: true,
              data: {
                id: 42,
                title: 'Updated Series',
                note: null,
                recurrenceType: 'CUSTOM',
                dayOfWeek: null,
                startTime: null,
                endTime: null,
                startAt: '2026-12-07T02:00:00Z',
                endAt: '2026-12-07T03:00:00Z',
                effectiveFrom: null,
                effectiveUntil: null,
                warnings: ['EVENT_OVERLAP'],
                createdAt: '2026-12-01T00:00:00Z',
                updatedAt: '2026-12-03T00:00:00Z',
                timeZone: HCM,
                location: 'Zoom',
                url: 'https://zoom.us/j/123',
                droppedExceptions: 2,
                pastSeriesId: 41,
                overlapCheck: {
                  checkedFrom: '2026-12-03T00:00:00Z',
                  checkedUntil: '2027-03-03T00:00:00Z',
                  overlappingOccurrences: 1,
                },
              },
            })
          }
          if (req.url.includes('/fixed-events/42?scope=THIS_ONLY') && req.method === 'DELETE') {
            return new Response(null, { status: 204 })
          }
          return json(404, { success: false })
        })

        const payload = {
          title: 'Updated Series',
          note: null,
          recurrenceType: 'CUSTOM',
          dayOfWeek: null,
          startTime: null,
          endTime: null,
          startAt: '2026-12-07T02:00:00Z',
          endAt: '2026-12-07T03:00:00Z',
          effectiveFrom: null,
          effectiveUntil: null,
          timeZone: HCM,
          location: 'Zoom',
          url: 'https://zoom.us/j/123',
          rule: { unit: 'WEEK', interval: 1, weekdays: [1, 3], endMode: 'COUNT', count: 5 },
          scope: 'THIS_AND_FOLLOWING',
          occurrenceKey: '2026-12-07T09:00:00+07:00',
        }

        const preview = await availabilityApi.previewFixedEvent(payload, {
          fixedEventId: 42,
          limit: 10,
        })
        expectEqual(preview.droppedExceptions, 2, 'preview reports droppedExceptions')
        expectEqual(
          preview.occurrences[0].occurrenceKey,
          '2026-12-07T09:00:00+07:00',
          'preview returns occurrenceKey',
        )

        const saved = await availabilityApi.updateFixedEvent(42, payload)
        expectEqual(saved.pastSeriesId, 41, 'pastSeriesId returned')
        expectEqual(saved.overlapCheck?.overlappingOccurrences, 1, 'overlapCheck returned')

        await availabilityApi.deleteFixedEvent(42, {
          scope: 'THIS_ONLY',
          occurrenceKey: '2026-12-07T09:00:00+07:00',
        })
        expectEqual(
          calls[2].url.endsWith(
            '/fixed-events/42?scope=THIS_ONLY&occurrenceKey=2026-12-07T09%3A00%3A00%2B07%3A00',
          ),
          true,
          'scoped delete query params',
        )
      },
    )

    await check(
      'T35e',
      'alternatives & selective Confirm: confirm-preview, exact sessionIds, replacements, and empty guard',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi } = await load(server)
        const batch = {
          proposalId: 300,
          version: 4,
          status: 'PROPOSED',
          horizonStart: '2026-12-04T00:00:00Z',
          horizonEnd: '2026-12-11T00:00:00Z',
          sessions: [
            {
              sessionId: 101,
              taskId: 5,
              taskTitle: 'Task 5',
              startAt: '2026-12-04T02:00:00Z',
              endAt: '2026-12-04T03:00:00Z',
              status: 'PROPOSED',
              version: 0,
            },
            {
              sessionId: 102,
              taskId: 6,
              taskTitle: 'Task 6',
              startAt: '2026-12-04T04:00:00Z',
              endAt: '2026-12-04T05:00:00Z',
              status: 'PROPOSED',
              version: 0,
            },
          ],
          unscheduledTasks: [],
          createdAt: '2026-12-03T00:00:00Z',
          confirmedAt: null,
        }

        useFakeFetch((req) => {
          if (req.url.includes('/calendar?')) {
            return json(200, {
              success: true,
              data: {
                start: '2026-12-04T00:00:00Z',
                end: '2026-12-11T00:00:00Z',
                timezone: HCM,
                sessions: [],
                fixedEvents: [],
                groupEvents: [],
                conflicts: [],
              },
            })
          }
          if (req.url.endsWith('/schedules/generate'))
            return json(200, { success: true, data: batch })
          if (req.url.endsWith('/schedules/alternatives')) {
            return json(200, {
              success: true,
              data: {
                alternatives: [],
                searchedFrom: '2026-12-04T00:00:00Z',
                searchedUntil: '2026-12-11T00:00:00Z',
                noSlotReason: 'NO_FREE_SLOT',
              },
            })
          }
          if (req.url.endsWith('/schedules/300/confirm-preview')) {
            return json(200, {
              success: true,
              data: {
                proposalId: 300,
                version: 4,
                valid: true,
                selected: [batch.sessions[0]],
                replacements: [
                  {
                    sessionId: 88,
                    taskId: 5,
                    oldStartAt: '2026-12-05T02:00:00Z',
                    oldEndAt: '2026-12-05T03:00:00Z',
                    replacedBySessionId: 101,
                    newStartAt: '2026-12-04T02:00:00Z',
                    newEndAt: '2026-12-04T03:00:00Z',
                  },
                ],
                unselected: [batch.sessions[1]],
                conflicts: [],
              },
            })
          }
          if (req.url.endsWith('/schedules/300/confirm')) {
            return json(200, {
              success: true,
              data: { ...batch, status: 'CONFIRMED', version: 5 },
            })
          }
          return json(404, { success: false })
        })

        const alt = await scheduleApi.scheduleApi.findAlternatives({
          taskId: 5,
          durationMinutes: 60,
          excludeSessionId: 101,
        })
        expectEqual(alt.noSlotReason, 'NO_FREE_SLOT', 'noSlotReason returned')

        let state = null
        const ctrl = scheduleApi.createScheduleController((s) => {
          state = s
        })
        await ctrl.setRange('2026-12-04T00:00:00Z', '2026-12-11T00:00:00Z', HCM)
        await ctrl.generate({
          windowStart: '2026-12-04T00:00:00Z',
          windowEnd: '2026-12-11T00:00:00Z',
        })
        expectEqual(
          state.selectedSessionIds.join(','),
          '101,102',
          'all draft sessions selected initially',
        )

        ctrl.toggleDraftSessionSelection(102)
        expectEqual(state.selectedSessionIds.join(','), '101', 'unselected 102')
        ctrl.setReplacement(101, { sessionId: 88, version: 2 })

        const preview = await ctrl.refreshConfirmPreview()
        expectEqual(preview.replacements.length, 1, 'confirm-preview shows old-to-new replacement')
        expectEqual(preview.unselected.length, 1, 'confirm-preview shows unselected session')

        calls.length = 0
        await ctrl.confirm()
        await settle()
        const confirmCall = calls.find((c) => c.url.endsWith('/schedules/300/confirm'))
        expectEqual(
          confirmCall?.body,
          JSON.stringify({
            version: 4,
            sessionIds: [101],
            replacements: [
              { proposedSessionId: 101, replacesSessionId: 88, replacesSessionVersion: 2 },
            ],
          }),
          'exact selective Confirm payload',
        )

        // Empty selection must never send POST /confirm
        await ctrl.generate({
          windowStart: '2026-12-04T00:00:00Z',
          windowEnd: '2026-12-11T00:00:00Z',
        })
        ctrl.setSelectedSessionIds([])
        calls.length = 0
        const emptyOk = await ctrl.confirm()
        expectEqual(emptyOk, false, 'empty selection rejected locally')
        expectEqual(
          calls.some((c) => c.url.endsWith('/confirm')),
          false,
          'no confirm request sent when selection is empty',
        )
      },
    )

    await check(
      'T35f',
      'account isolation: token switch drops in-flight confirm-preview and manual place responses',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { scheduleApi, auth } = await load(server)
        const pendingPreview = deferred()
        const pendingPlace = deferred()
        useFakeFetch((req) => {
          if (req.url.includes('/calendar?')) {
            return json(200, {
              success: true,
              data: {
                start: '2026-12-04T00:00:00Z',
                end: '2026-12-11T00:00:00Z',
                timezone: HCM,
                sessions: [],
                fixedEvents: [],
                groupEvents: [],
                conflicts: [],
              },
            })
          }
          if (req.url.endsWith('/schedules/generate')) {
            return json(200, {
              success: true,
              data: {
                proposalId: 400,
                version: 1,
                status: 'PROPOSED',
                horizonStart: '2026-12-04T00:00:00Z',
                horizonEnd: '2026-12-11T00:00:00Z',
                sessions: [
                  {
                    sessionId: 201,
                    taskId: 9,
                    taskTitle: 'T9',
                    startAt: '2026-12-04T02:00:00Z',
                    endAt: '2026-12-04T03:00:00Z',
                    status: 'PROPOSED',
                    version: 0,
                  },
                ],
                unscheduledTasks: [],
                createdAt: '2026-12-03T00:00:00Z',
                confirmedAt: null,
              },
            })
          }
          if (req.url.endsWith('/confirm-preview')) return pendingPreview.promise
          if (req.url.endsWith('/schedules/sessions')) return pendingPlace.promise
          return json(404, { success: false })
        })

        let state = null
        const ctrl = scheduleApi.createScheduleController((s) => {
          state = s
        })
        await ctrl.setRange('2026-12-04T00:00:00Z', '2026-12-11T00:00:00Z', HCM)
        await ctrl.generate({
          windowStart: '2026-12-04T00:00:00Z',
          windowEnd: '2026-12-11T00:00:00Z',
        })

        const p1 = ctrl.refreshConfirmPreview()
        const p2 = ctrl.placeManualSession({
          taskId: 9,
          startAt: '2026-12-04T05:00:00Z',
          endAt: '2026-12-04T06:00:00Z',
        })
        auth.setToken('fake-b')
        ctrl.syncWithStorage()

        pendingPreview.release(
          json(200, {
            success: true,
            data: {
              proposalId: 400,
              version: 1,
              valid: true,
              selected: [],
              replacements: [],
              unselected: [],
              conflicts: [],
            },
          }),
        )
        pendingPlace.release(
          json(201, {
            success: true,
            data: {
              session: {
                sessionId: 999,
                taskId: 9,
                taskTitle: 'T9',
                startAt: '2026-12-04T05:00:00Z',
                endAt: '2026-12-04T06:00:00Z',
                status: 'CONFIRMED',
                version: 0,
                source: 'MANUAL',
                manualIntent: true,
                assignmentId: null,
              },
              warnings: [{ code: 'SESSION_OVERLAP', message: 'Overlap' }],
              remainingAutoMinutes: 0,
            },
          }),
        )
        const [res1, res2] = await Promise.all([p1, p2])
        expectEqual(res1, null, 'late confirm-preview dropped after account switch')
        expectEqual(res2.ok, false, 'late manual place rejected after account switch')
        expectEqual(state.confirmPreview, null, 'account B confirmPreview stays null')
        expectEqual(state.manualWarnings.length, 0, 'account B manualWarnings stays empty')
      },
    )

    // ---------- T36: AI assistant chat (phase 1): wire messages, history trimming, requests, answers ----------
    await check(
      'T36a',
      'assistant: USER text, ADVICE verbatim with its signature, DATA only as a reference (never its text)',
      async () => {
        reset()
        const { assistant } = await load(server)
        expectEqual(
          JSON.stringify(
            assistant.toWireMessage({ id: 1, role: 'user', text: 'Hôm nay mình có gì?' }),
          ),
          JSON.stringify({ role: 'USER', text: 'Hôm nay mình có gì?' }),
          'USER',
        )
        const advice = {
          id: 2,
          role: 'assistant',
          kind: 'ADVICE',
          text: 'Bước 1…\nBước 2…',
          issuedAt: '2026-12-03T01:00:00.123Z',
          signature: 'v1.abc',
        }
        expectEqual(
          JSON.stringify(assistant.toWireMessage(advice)),
          JSON.stringify({
            role: 'ASSISTANT',
            kind: 'ADVICE',
            text: 'Bước 1…\nBước 2…',
            issuedAt: '2026-12-03T01:00:00.123Z',
            signature: 'v1.abc',
          }),
          'ADVICE verbatim',
        )
        const data = {
          topic: 'FREE_TIME',
          date: '2026-12-04',
          partOfDay: 'EVENING',
          durationMinutes: 45,
        }
        const wire = assistant.toWireMessage({
          id: 3,
          role: 'assistant',
          kind: 'DATA',
          text: 'Tối mai bạn rảnh 19:00–20:00 (Ôn thi riêng tư)',
          data,
        })
        expectEqual(
          JSON.stringify(wire),
          JSON.stringify({ role: 'ASSISTANT', kind: 'DATA', data }),
          'DATA ref',
        )
        expectEqual('text' in wire, false, 'DATA text never sent')
      },
    )

    await check(
      'T36b',
      'assistant: trimming keeps the new question, drops the oldest question–answer pairs, never splits a pair',
      async () => {
        reset()
        const { assistant } = await load(server)
        const pair = (n, answer) => [{ id: 2 * n, role: 'user', text: `q${n}` }, answer(2 * n + 1)]
        const advice = (text) => (id) => ({
          id,
          role: 'assistant',
          kind: 'ADVICE',
          text,
          issuedAt: '2026-12-03T01:00:00.000Z',
          signature: 'v1.x',
        })
        const dataAnswer = (text) => (id) => ({
          id,
          role: 'assistant',
          kind: 'DATA',
          text,
          data: { topic: 'TODAY' },
        })
        // 10 pairs = 20 messages + the question = 21 > 20 → the oldest pair goes.
        const ten = Array.from({ length: 10 }, (_, i) => pair(i, advice('a'))).flat()
        const trimmed = assistant.trimHistory(ten, 'mới')
        expectEqual(trimmed.length, 18, '9 pairs kept')
        expectEqual(trimmed[0].text, 'q1', 'oldest pair dropped')
        expectEqual(trimmed[0].role, 'user', 'starts with a question')
        expectEqual(
          assistant.buildRequest(ten, 'mới', null).messages.length,
          19,
          '18 kept + question (pairs never split)',
        )
        // 8 longest answers (1500 code points, emoji) + questions = 12008 + 1 > 12000 → one pair goes.
        const longest = '😀'.repeat(assistant.ADVICE_TEXT_MAX)
        const eight = Array.from({ length: 8 }, (_, i) => pair(i, advice(longest))).flat()
        const byText = assistant.trimHistory(eight, '?')
        expectEqual(byText.length, 14, '7 pairs kept')
        expectEqual(byText[0].text, 'q1', 'oldest dropped by size')
        // DATA text stays on screen only: it does not count towards the 12000 code points.
        const nine = Array.from({ length: 9 }, (_, i) =>
          pair(i, dataAnswer('x'.repeat(5000))),
        ).flat()
        expectEqual(assistant.trimHistory(nine, '?').length, 18, 'DATA text not counted')
        // A pair with a question but a failed answer never exists: history only grows on success.
        expectEqual(assistant.trimHistory([], 'q').length, 0, 'empty history')
      },
    )

    await check(
      'T36c',
      'assistant: the longest ADVICE answer is sent back unchanged with the follow-up question and the context',
      async () => {
        reset({ [KEY]: 'tok-a' })
        const { assistant, aiApi } = await load(server)
        const longest = 'ă'.repeat(assistant.ADVICE_TEXT_MAX)
        const history = [
          { id: 1, role: 'user', text: 'Thứ Sáu mình thuyết trình, nên chuẩn bị gì?' },
          {
            id: 2,
            role: 'assistant',
            kind: 'ADVICE',
            text: longest,
            issuedAt: '2026-12-03T01:00:00.000Z',
            signature: 'v1.sig',
          },
        ]
        const context = { topic: 'ADVICE' }
        const body = assistant.buildRequest(history, 'Vậy bước thứ hai là gì?', context)
        useFakeFetch(() =>
          json(200, {
            success: true,
            data: {
              reply: 'Bước 2: …',
              kind: 'ADVICE',
              issuedAt: '2026-12-03T01:01:00.000Z',
              signature: 'v1.next',
              context: { topic: 'ADVICE' },
            },
          }),
        )
        const response = await aiApi.sendAssistantMessage(body)
        expectEqual(calls[0].method, 'POST', 'method')
        expectEqual(calls[0].url, '/api/v1/ai/assistant/chat', 'URL')
        expectEqual(calls[0].auth, 'Bearer tok-a', 'bearer')
        const sent = JSON.parse(calls[0].body)
        expectEqual(sent.messages.length, 3, '3 messages')
        expectEqual(sent.messages[1].text, longest, 'longest answer verbatim')
        expectEqual(sent.messages[1].signature, 'v1.sig', 'signature kept')
        expectEqual(sent.messages[2].text, 'Vậy bước thứ hai là gì?', 'question last')
        expectEqual(JSON.stringify(sent.context), JSON.stringify(context), 'context sent')
        expectEqual(response.signature, 'v1.next', 'response data')
        expectEqual(
          'context' in assistant.buildRequest([], 'Hôm nay?', null),
          false,
          'no context on a new conversation',
        )
      },
    )

    await check(
      'T36d',
      'assistant: 400 on the conversation asks for a new one; 429 / 503 are ApiErrors that keep the session',
      async () => {
        reset({ [KEY]: 'tok-a' })
        const { assistant, aiApi } = await load(server)
        const request = assistant.buildRequest([], 'Hôm nay?', null)
        useFakeFetch(() =>
          json(400, {
            success: false,
            code: 'INVALID_INPUT',
            message: 'Invalid input',
            data: { messages: 'An earlier answer was changed or has expired' },
          }),
        )
        try {
          await aiApi.sendAssistantMessage(request)
          throw new Error('expected 400')
        } catch (err) {
          expectEqual(err.status, 400, 'status')
          expectEqual(assistant.isConversationRejected(err.fieldErrors), true, 'restart offered')
        }
        for (const fields of [
          { 'messages[1].signature': 'size' },
          { 'context.taskIds': 'size' },
          { messages: 'x' },
        ])
          expectEqual(assistant.isConversationRejected(fields), true, JSON.stringify(fields))
        expectEqual(assistant.isConversationRejected({}), false, 'no field')
        expectEqual(assistant.isConversationRejected({ messagesX: 'x' }), false, 'other field')
        useFakeFetch(() =>
          json(429, { success: false, code: 'TOO_MANY_REQUESTS', message: 'Too many requests' }),
        )
        await expectApiError(aiApi.sendAssistantMessage(request), 429, 'TOO_MANY_REQUESTS')
        useFakeFetch(() =>
          json(503, { success: false, code: 'AI_UNAVAILABLE', message: 'AI unavailable' }),
        )
        await expectApiError(aiApi.sendAssistantMessage(request), 503, 'AI_UNAVAILABLE')
        expectEqual(store.get(KEY), 'tok-a', 'session kept')
        expectEqual(calls.length, 1, 'never retried')
      },
    )

    await check(
      'T36e',
      'assistant: answers become entries only when complete (ADVICE signed, DATA with its reference)',
      async () => {
        reset()
        const { assistant } = await load(server)
        const advice = assistant.entryFromResponse(
          {
            reply: 'Gợi ý',
            kind: 'ADVICE',
            issuedAt: '2026-12-03T01:00:00.000Z',
            signature: 'v1.s',
          },
          7,
        )
        expectEqual(advice?.kind, 'ADVICE', 'ADVICE entry')
        expectEqual(advice?.signature, 'v1.s', 'signature kept')
        const data = assistant.entryFromResponse(
          { reply: 'Hôm nay…', kind: 'DATA', data: { topic: 'TODAY', date: '2026-12-03' } },
          8,
        )
        expectEqual(data?.kind, 'DATA', 'DATA entry')
        expectEqual(data?.data?.date, '2026-12-03', 'reference kept')
        expectEqual(
          assistant.entryFromResponse({ reply: 'x', kind: 'ADVICE', issuedAt: 'x' }, 9),
          null,
          'unsigned ADVICE',
        )
        expectEqual(
          assistant.entryFromResponse({ reply: 'x', kind: 'DATA' }, 9),
          null,
          'DATA without ref',
        )
        expectEqual(assistant.entryFromResponse({ kind: 'DATA', data: {} }, 9), null, 'no reply')
      },
    )

    await check(
      'T36f',
      'assistant: question limit (1000 code points, blank blocked) mirrors the backend limits',
      async () => {
        reset()
        const { assistant } = await load(server)
        expectEqual(assistant.questionError('   ') !== null, true, 'blank rejected')
        expectEqual(assistant.questionError('😀'.repeat(1000)), null, '1000 emoji accepted')
        expectEqual(assistant.questionError('a'.repeat(1001)) !== null, true, '1001 rejected')
        expectEqual(
          [
            assistant.USER_TEXT_MAX,
            assistant.ADVICE_TEXT_MAX,
            assistant.MESSAGES_MAX,
            assistant.TOTAL_TEXT_MAX,
          ].join(),
          '1000,1500,20,12000',
          'AssistantLimits',
        )
      },
    )

    // ---------- T37: shared date-time text (lib/datetime.ts) ----------

    await check(
      'T37a',
      'datetime: an instant is shown in the account zone (never the browser zone) and follows the UI language',
      async () => {
        const dt = await server.ssrLoadModule('/src/lib/datetime.ts')
        const iso = '2026-12-03T11:05:00Z'
        expectEqual(
          dt.formatInstant(iso, 'Asia/Ho_Chi_Minh', '', 'vi'),
          '18:05 03/12/2026',
          'vi, +07',
        )
        expectEqual(
          dt.formatInstant(iso, 'Asia/Ho_Chi_Minh', '', 'en'),
          '03/12/2026, 18:05',
          'en, +07',
        )
        expectEqual(
          dt.formatInstant(iso, 'America/New_York', '', 'vi'),
          '06:05 03/12/2026',
          'New York, -05',
        )
        expectEqual(
          dt.formatInstant('2026-12-03T17:30:00Z', 'Asia/Ho_Chi_Minh', '', 'vi'),
          '00:30 04/12/2026',
          'past midnight',
        )
        expectEqual(
          dt.formatInstant('2026-12-03T17:00:00Z', 'Asia/Ho_Chi_Minh', '', 'vi'),
          '00:00 04/12/2026',
          'midnight is 00:00, not 24:00',
        )
      },
    )

    await check('T37b', 'datetime: empty, unreadable and unknown-zone values', async () => {
      const dt = await server.ssrLoadModule('/src/lib/datetime.ts')
      expectEqual(dt.formatInstant(null, 'Asia/Ho_Chi_Minh', '—', 'vi'), '—', 'null → empty text')
      expectEqual(dt.formatInstant(undefined, 'Asia/Ho_Chi_Minh', '', 'vi'), '', 'undefined → ""')
      expectEqual(
        dt.formatInstant('not a date', 'Asia/Ho_Chi_Minh', '', 'vi'),
        'not a date',
        'unreadable kept',
      )
      expectEqual(
        dt.formatInstant('2026-12-03T11:05:00Z', 'Nowhere/Land', '', 'vi'),
        '18:05 03/12/2026',
        'unknown zone falls back to Asia/Ho_Chi_Minh',
      )
      expectEqual(dt.resolveZone(''), 'Asia/Ho_Chi_Minh', 'empty zone')
      expectEqual(dt.resolveZone('Europe/Paris'), 'Europe/Paris', 'valid zone kept')
    })

    await check(
      'T37c',
      'calendar texts follow the UI language (weekday, duration, kind label) and come back to Vietnamese',
      async () => {
        const i18n = (await server.ssrLoadModule('/src/i18n/index.ts')).default
        const ct = await server.ssrLoadModule('/src/features/schedule/calendarTime.ts')
        try {
          await i18n.changeLanguage('en')
          expectEqual(ct.weekdayLabel('2026-12-07'), 'Mon', 'en weekday')
          expectEqual(ct.durationText(90 * 60_000), '1 h 30 min', 'en duration')
          expectEqual(ct.KIND_LABELS.proposed, 'Proposed', 'en kind')
        } finally {
          await i18n.changeLanguage('vi')
        }
        expectEqual(ct.weekdayLabel('2026-12-07'), 'T2', 'vi weekday')
        expectEqual(ct.durationText(90 * 60_000), '1 giờ 30 phút', 'vi duration')
      },
    )

    await check(
      'T42',
      'scheduling setup (UI/UX Phase 3, 3.1): active rules and fixed events counted, unreadable lists hidden',
      async () => {
        reset({ [KEY]: 'fake-a' })
        await load(server)
        const m = await server.ssrLoadModule('/src/features/schedule/schedulingSetup.ts')
        const none = m.setupStatus([{ id: 1, active: false }], [])
        expectEqual(none?.activeRules, 0, 'switched-off rule not counted')
        expectEqual(none?.needsRules, true, 'no active rule → warning')
        const some = m.setupStatus(
          [{ id: 1, active: true }, { id: 2 }, { id: 3, active: false }, null],
          [{ id: 9 }, { id: 10 }],
        )
        expectEqual(some?.activeRules, 2, 'active (or unspecified) rules counted, null skipped')
        expectEqual(some?.fixedEvents, 2, 'fixed events counted')
        expectEqual(some?.needsRules, false, 'active rule → no warning')
        expectEqual(m.setupStatus(null, []), null, 'unreadable rules → hidden')
        expectEqual(m.setupStatus([], { content: [] }), null, 'unreadable events → hidden')

        // NO_AVAILABILITY_RULE from Generate flags the link to the rules; another error does not.
        const { scheduleApi } = await load(server)
        let latest = scheduleApi.INITIAL_SCHEDULE_STATE
        const controller = scheduleApi.createScheduleController((next) => (latest = next))
        const request = {
          windowStart: '2026-12-10T01:00:00Z',
          windowEnd: '2026-12-17T01:00:00Z',
        }
        useFakeFetch(() =>
          json(422, { success: false, code: 'NO_AVAILABILITY_RULE', message: 'No rule' }),
        )
        expectEqual(await controller.generate(request), false, 'generate refused')
        expectEqual(latest.generateNeedsRules, true, 'NO_AVAILABILITY_RULE → link shown')
        expectEqual(
          latest.generateError,
          'Chưa có quy tắc thời gian rảnh nào. Hãy cấu hình khung giờ học/làm việc hàng tuần trước.',
          'NO_AVAILABILITY_RULE text',
        )
        controller.dismiss('generateError')
        expectEqual(latest.generateNeedsRules, false, 'dismiss clears the link')
        useFakeFetch(() => json(500, { success: false, code: 'INTERNAL_ERROR', message: 'x' }))
        await controller.generate(request)
        expectEqual(latest.generateNeedsRules, false, 'other error → no link')
      },
    )

    await check(
      'T43',
      'pending counts (UI/UX Phase 3, 3.2): exact GETs, list length / totalElements, failures hidden, account switch and newest refresh win',
      async () => {
        reset({ [KEY]: 'fake-a' })
        await load(server)
        const m = await server.ssrLoadModule('/src/features/groups/pendingCountsStore.ts')
        expectEqual(m.readAssignmentCount([{ id: 1 }, { id: 2 }]), 2, 'assignment list length')
        expectEqual(m.readAssignmentCount({ content: [] }), null, 'assignment non-list')
        expectEqual(m.readInvitationCount({ totalElements: 4, content: [] }), 4, 'totalElements')
        expectEqual(m.readInvitationCount({ totalElements: -1 }), null, 'negative total')
        expectEqual(m.readInvitationCount({ totalElements: 1.5 }), null, 'fractional total')
        expectEqual(m.readInvitationCount([]), null, 'missing total')

        const page = (total) =>
          json(200, {
            success: true,
            data: {
              content: [],
              page: 0,
              size: 1,
              totalElements: total,
              totalPages: 1,
              last: true,
            },
          })
        useFakeFetch((req) =>
          req.url.includes('/assignments')
            ? json(200, { success: true, data: [{ id: 1 }, { id: 2 }, { id: 3 }] })
            : page(5),
        )
        expectEqual(await m.refreshPendingCounts(), 'ok', 'refresh')
        expectEqual(calls.length, 2, 'two GETs')
        expectEqual(
          calls.some((c) => c.url === '/api/v1/assignments?status=PENDING' && c.method === 'GET'),
          true,
          'assignments GET',
        )
        expectEqual(
          calls.some((c) => c.url === '/api/v1/group-invitations?status=PENDING&page=0&size=1'),
          true,
          'invitations GET (size 1)',
        )
        expectEqual(m.pendingCountsFor('fake-a').assignments, 3, 'assignments count')
        expectEqual(m.pendingCountsFor('fake-a').invitations, 5, 'invitations count')
        expectEqual(m.pendingCountsFor('fake-b').assignments, null, 'other token sees nothing')

        // One GET failing hides only its own count.
        useFakeFetch((req) =>
          req.url.includes('/assignments')
            ? json(500, { success: false, code: 'INTERNAL_ERROR', message: 'x' })
            : page(2),
        )
        await m.refreshPendingCounts()
        expectEqual(m.pendingCountsFor('fake-a').assignments, null, 'failed count hidden')
        expectEqual(m.pendingCountsFor('fake-a').invitations, 2, 'other count kept')

        // A late answer for the previous account is dropped.
        const gate = deferred()
        useFakeFetch(() => gate.promise)
        const late = m.refreshPendingCounts()
        store.set(KEY, 'fake-b')
        gate.release(page(9))
        expectEqual(await late, 'stale', 'account switched meanwhile')
        expectEqual(m.pendingCountsFor('fake-b').invitations, null, 'new account: nothing yet')
        expectEqual(m.pendingCountsFor('fake-a').invitations, 2, 'old result untouched')

        // The newest refresh wins over an older one that answers later.
        const older = deferred()
        let n = 0
        useFakeFetch(() => (n++ < 2 ? older.promise : page(1)))
        const first = m.refreshPendingCounts()
        const second = m.refreshPendingCounts()
        expectEqual(await second, 'ok', 'newest refresh')
        older.release(page(7))
        expectEqual(await first, 'stale', 'older refresh dropped')
        expectEqual(m.pendingCountsFor('fake-b').invitations, 1, 'newest count kept')

        store.delete(KEY)
        expectEqual(await m.refreshPendingCounts(), 'signed-out', 'no token')
        expectEqual(m.pendingCountsFor('fake-b').invitations, null, 'cleared on sign-out')
      },
    )

    await check(
      'T44',
      'group sections and breadcrumb (UI/UX Phase 3, 3.3–3.4): ?section= parsing, other params kept, nav labels, collaboration root',
      async () => {
        reset({ [KEY]: 'fake-a' })
        await load(server)
        const g = await server.ssrLoadModule('/src/features/groups/groupSections.ts')
        expectEqual(g.parseSection(null), 'overview', 'missing → overview')
        expectEqual(g.parseSection('bogus'), 'overview', 'unknown → overview')
        expectEqual(g.parseSection('members'), 'members', 'known kept')
        expectEqual(
          g.withSection(new URLSearchParams('taskId=4'), 'tasks').toString(),
          'taskId=4&section=tasks',
          'set keeps other params',
        )
        expectEqual(
          g.withSection(new URLSearchParams('section=events&x=1'), 'overview').toString(),
          'x=1',
          'overview removes the param',
        )
        const nav = await server.ssrLoadModule('/src/app/nav.ts')
        expectEqual(nav.DEFAULT_APP_PATH, '/tasks', 'home stays /tasks (D3)')
        expectEqual(nav.navLabel(nav.findNavItem('/events/3')), 'Sự kiện', '/events label')
        expectEqual(nav.navLabel(nav.findNavItem('/groups/7')), 'Nhóm', 'group detail label')
        expectEqual(nav.breadcrumbRootKey('/groups'), 'common.collabSpace', '/groups root')
        expectEqual(nav.breadcrumbRootKey('/groups/7'), 'common.collabSpace', 'group detail root')
        expectEqual(nav.breadcrumbRootKey('/groupsx'), 'common.personalSpace', 'prefix only')
        expectEqual(nav.breadcrumbRootKey('/tasks'), 'common.personalSpace', 'personal root')
      },
    )

    await check(
      'T45',
      'planning window on the setup card (SCH-PW-UI): rules partly / fully outside counted, switched-off ignored, bad window hidden',
      async () => {
        reset({ [KEY]: 'fake-a' })
        await load(server)
        const m = await server.ssrLoadModule('/src/features/schedule/schedulingSetup.ts')
        const win = { planningStart: '08:00:00', planningEnd: '18:00:00' }
        const rules = [
          { id: 1, startTime: '09:00:00', endTime: '17:00:00' }, // inside
          { id: 2, startTime: '07:00', endTime: '10:00' }, // partly before
          { id: 3, startTime: '17:00:00', endTime: '20:00:00' }, // partly after
          { id: 4, startTime: '19:00:00', endTime: '21:00:00' }, // fully after
          { id: 5, startTime: '06:00:00', endTime: '08:00:00' }, // ends at start → unused
          { id: 6, startTime: '20:00:00', endTime: '22:00:00', active: false }, // switched off
          { id: 7, startTime: '08:00:00', endTime: '18:00:00' }, // exactly the window
        ]
        const s = m.setupStatus(rules, [], win)
        expectEqual(s?.window?.start, '08:00', 'window start as HH:mm')
        expectEqual(s?.window?.end, '18:00', 'window end as HH:mm')
        expectEqual(s?.rulesOutside, 4, 'partly + fully outside, switched-off not counted')
        expectEqual(s?.rulesUnused, 2, 'only rules entirely outside')
        expectEqual(s?.activeRules, 6, 'active count unchanged')

        expectEqual(m.setupStatus(rules, [], null)?.window, null, 'no profile → no window')
        expectEqual(m.setupStatus(rules, [], null)?.rulesOutside, 0, 'no window → nothing outside')
        const bad = m.setupStatus(rules, [], { planningStart: '18:00', planningEnd: '08:00' })
        expectEqual(bad?.window, null, 'start ≥ end → hidden (backend does not limit)')
        expectEqual(bad?.rulesOutside, 0, 'invalid window → nothing outside')
        expectEqual(
          m.setupStatus(rules, [], { planningStart: 'x', planningEnd: '18:00' })?.window,
          null,
          'unreadable time → hidden',
        )
        expectEqual(m.setupStatus(rules, []).window, null, 'old two-argument call still works')

        const late = m.setupStatus(rules, [], {
          planningStart: '08:00:00',
          planningEnd: '23:59:59',
        })
        expectEqual(late?.window?.end, '23:59', 'end 23:59:59 shown as 23:59')
        expectEqual(late?.rulesOutside, 2, 'only the rules starting before 08:00 are outside')
        expectEqual(late?.rulesUnused, 1, 'rule ending at 08:00 unused')
      },
    )

    await check(
      'T41',
      'subtask progress (T07c): count over children not cancelled, every child cancelled = percent null shown as —',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { groupTasksApi } = await load(server)
        const h = await server.ssrLoadModule('/src/features/tasks/hierarchy.ts')
        const allCancelled = {
          total: 2,
          completed: 0,
          cancelled: 2,
          percent: null,
          completionEligible: false,
        }
        expectEqual(h.progressText(allCancelled), '— (cả 2 việc con đã hủy)', 'all cancelled text')
        expectEqual(h.progressWidth(allCancelled), 0, 'all cancelled bar')
        const half = {
          total: 3,
          completed: 1,
          cancelled: 1,
          percent: 50,
          completionEligible: false,
        }
        expectEqual(
          h.progressText(half),
          '1/2 việc con hoàn thành (50%) · 1 việc con đã hủy',
          'count over children not cancelled',
        )
        const none = { total: 2, completed: 0, cancelled: 0, percent: 0, completionEligible: false }
        expectEqual(h.progressText(none), '0/2 việc con hoàn thành (0%)', 'no cancelled suffix')
        expectEqual(h.progressWidth({ percent: 140 }), 100, 'bar width capped')

        const read = groupTasksApi.toProgress
        expectEqual(
          read(allCancelled)?.percent,
          null,
          'group: all cancelled kept with null percent',
        )
        expectEqual(read(half)?.percent, 50, 'group: percent kept')
        expectEqual(
          read({ ...allCancelled, percent: 0 }),
          null,
          'group: all cancelled with a percent dropped',
        )
        expectEqual(read({ ...half, percent: null }), null, 'group: missing percent dropped')
        expectEqual(read({ ...half, completed: 3 }), null, 'group: counts above total dropped')
        expectEqual(read({ ...half, percent: 101 }), null, 'group: percent above 100 dropped')
      },
    )

    await check(
      'T40',
      'group task hierarchy (T07b): parent/progress read, newTask.parentTaskId, 409 texts, parent line, history label',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { api, groupTasksApi, assignmentsApi, assignmentHistoryStore } = await load(server)
        const h = await server.ssrLoadModule('/src/features/groups/groupTaskHierarchy.ts')
        const row = (extra) => ({
          id: 3,
          title: 'Child',
          priority: 'HIGH',
          status: 'TODO',
          estimatedDurationMinutes: 30,
          ...extra,
        })
        const progress = {
          total: 3,
          completed: 1,
          cancelled: 1,
          percent: 50,
          completionEligible: false,
        }
        useFakeFetch(() =>
          json(200, {
            success: true,
            data: {
              content: [
                row({ parentTaskId: 2, progress: null }),
                row({ id: 2, title: 'Parent', parentTaskId: null, progress }),
                row({ id: 4, parentTaskId: -1, progress: { ...progress, percent: 140 } }),
              ],
              page: 0,
              size: 20,
              totalElements: 3,
              totalPages: 1,
              last: true,
            },
          }),
        )
        const page = await groupTasksApi.listGroupTasks(7, 0)
        expectEqual(page.content[0].parentTaskId, 2, 'parent id read')
        expectEqual(page.content[0].progress, null, 'leaf has no progress')
        expectEqual(page.content[1].progress?.completed, 1, 'progress read')
        expectEqual(page.content[2].parentTaskId, null, 'invalid parent id dropped')
        expectEqual(page.content[2].progress, null, 'unreadable progress dropped')
        expectEqual(
          calls[0].url.endsWith('/groups/7/tasks?page=0&size=20'),
          true,
          'list URL unchanged',
        )

        expectEqual(
          h.parentLine(page.content[0], page.content),
          'Việc con của: Parent',
          'parent named',
        )
        expectEqual(
          h.parentLine({ parentTaskId: 99 }, page.content),
          'Việc con của công việc #99',
          'parent off page',
        )
        expectEqual(h.parentLine({ parentTaskId: null }, page.content), null, 'root task')
        expectEqual(
          h.progressLine(progress),
          '1/2 việc con hoàn thành (50%) · 1 việc con đã hủy',
          'progress text',
        )
        const candidates = h.parentCandidates([
          { id: 1, status: 'TODO' },
          { id: 2, status: 'COMPLETED' },
          { id: 3, status: 'CANCELLED' },
          { id: 4, status: 'IN_PROGRESS' },
        ])
        expectEqual(candidates.map((c) => c.id).join(','), '1,4', 'frozen tasks are not parents')

        const form = {
          title: 'Child',
          priority: 'HIGH',
          category: 'STUDY',
          duration: '30',
          deadline: '',
        }
        const withParent = assignmentsApi.buildNewTask({ ...form, parentTaskId: '12' }, 7)
        expectEqual(withParent.ok && withParent.task.parentTaskId, 12, 'parent sent as a number')
        for (const raw of ['', '0', 'abc', undefined]) {
          const built = assignmentsApi.buildNewTask({ ...form, parentTaskId: raw }, 7)
          expectEqual(built.ok && 'parentTaskId' in built.task, false, 'no parent for ' + raw)
        }

        expectEqual(
          h.hierarchyErrorText(new api.ApiError(409, 'TASK_HAS_OPEN_CHILDREN', 'x')),
          'Hãy hoàn thành hoặc hủy các việc con đang mở trước.',
          'open children text',
        )
        expectEqual(
          h.hierarchyErrorText(new api.ApiError(409, 'PARENT_FROZEN', 'x')),
          'Công việc cha đã hoàn thành hoặc đã hủy nên không nhận thêm việc con.',
          'frozen parent text',
        )
        expectEqual(
          h.hierarchyErrorText(new api.ApiError(409, 'STALE_VERSION', 'x')),
          null,
          'other 409',
        )
        expectEqual(h.hierarchyErrorText(new Error('net')), null, 'network error')
        expectEqual(
          assignmentHistoryStore.historyEventLabel('TASK_BECAME_PARENT'),
          'Trở thành công việc cha',
          'history label',
        )
      },
    )
    await check(
      'T38',
      'audit TGE follow-ups: task reopen offer, invite 429 text, EVENT_STARTED text and sole-LEADER leave',
      async () => {
        const { api } = await load(server)
        const a = await server.ssrLoadModule('/src/features/assignments/api/assignmentsApi.ts')
        const groupErrors = await server.ssrLoadModule('/src/features/groups/errors.ts')
        const events = await server.ssrLoadModule('/src/features/groups/groupEventsStore.ts')
        const done = (id, status, taskStatus = 'COMPLETED') => ({
          id,
          assignmentStatus: status,
          task: { taskId: 10, taskStatus, taskVersion: 3 },
        })
        const ended = [done(6, 'REVOKED'), done(5, 'DECLINED')]
        expectEqual(a.canReopenTask(ended[0], ended), true, 'ended assignment: task reopen offered')
        expectEqual(a.canReopenTask(ended[1], ended), false, 'second row deduplicated')
        const accepted = [done(7, 'ACCEPTED'), done(6, 'REVOKED')]
        expectEqual(
          a.canReopenTask(accepted[1], accepted),
          false,
          'not while an assignment is in effect',
        )
        expectEqual(a.canReopen(accepted[0]), true, 'per-assignment reopen still offered')
        const open = [done(6, 'REVOKED', 'TODO')]
        expectEqual(a.canReopenTask(open[0], open), false, 'TODO task not reopened')

        const tooMany = new api.ApiError(429, 'TOO_MANY_REQUESTS', 'x')
        expectEqual(
          groupErrors.inviteErrorOf(tooMany),
          'Bạn đã gửi quá nhiều lời mời trong một giờ. Vui lòng thử lại sau.',
          'invite 429 text',
        )
        const conflict = new api.ApiError(409, 'DATA_CONFLICT', 'x')
        expectEqual(
          events.eventActionErrorMessage(conflict, 'respond', 'EVENT_STARTED'),
          'Sự kiện đã bắt đầu nên không thể chấp nhận nữa. Bạn vẫn có thể từ chối cho đến khi sự kiện kết thúc.',
          'EVENT_STARTED text',
        )
        expectEqual(
          events.eventActionErrorMessage(conflict, 'respond', undefined),
          'Sự kiện đã bị hủy hoặc đã kết thúc.',
          'other respond 409 unchanged',
        )

        const labels = await server.ssrLoadModule('/src/features/groups/labels.ts')
        const leader = { userId: 1, role: 'LEADER' }
        const member = { userId: 2, role: 'MEMBER' }
        expectEqual(
          labels.leaveVariantOf({ successorUserId: null, members: [leader] }, 1),
          'leader-last',
          'sole LEADER can leave',
        )
        expectEqual(
          labels.leaveVariantOf({ successorUserId: null, members: [leader, member] }, 1),
          'leader-alone',
          'no successor but other members: blocked',
        )
        expectEqual(
          labels.leaveVariantOf({ successorUserId: 2, members: [leader, member] }, 1),
          'leader',
          'LEADER with successor',
        )
        expectEqual(
          labels.leaveVariantOf({ successorUserId: 2, members: [leader, member] }, 2),
          'member',
          'MEMBER',
        )
      },
    )

    await check(
      'T39',
      'task hierarchy (T07a): list level filters, subtask create, move to root with null, 409 texts, helpers',
      async () => {
        reset({ [KEY]: 'fake-a' })
        const { api } = await load(server)
        const taskApi = await server.ssrLoadModule('/src/features/tasks/api/taskApi.ts')
        const errors = await server.ssrLoadModule('/src/features/tasks/errors.ts')
        const h = await server.ssrLoadModule('/src/features/tasks/hierarchy.ts')
        const page = { content: [], page: 0, size: 10, totalElements: 0, totalPages: 0, last: true }
        const task = { id: 9, title: 'Child', status: 'TODO', version: 4, parentTaskId: null }
        useFakeFetch((req) =>
          json(200, { success: true, data: req.method === 'GET' ? page : task }),
        )

        await taskApi.listTasks({ rootOnly: true, page: 0, size: 10 })
        expectEqual(
          calls[0].url.endsWith('/tasks?rootOnly=true&page=0&size=10'),
          true,
          'root list URL',
        )
        await taskApi.listTasks({ parentTaskId: 5, rootOnly: true, status: 'TODO' })
        expectEqual(
          calls[1].url.endsWith('/tasks?status=TODO&parentTaskId=5'),
          true,
          'children list URL, never both filters: ' + calls[1].url,
        )
        await taskApi.createTask({ title: 'Child', parentTaskId: 5 })
        expectEqual(JSON.parse(calls[2].body).parentTaskId, 5, 'create carries parentTaskId')
        await taskApi.moveTask(9, { parentTaskId: null, version: 4 })
        expectEqual(calls[3].method, 'PATCH', 'move method')
        expectEqual(calls[3].url.endsWith('/tasks/9/parent'), true, 'move URL')
        expectEqual(
          calls[3].body,
          '{"parentTaskId":null,"version":4}',
          'move to root keeps the null key',
        )
        expectEqual(calls.length, 4, 'one request per call')

        const texts = {
          PARENT_NOT_ELIGIBLE:
            'Chỉ hoàn thành được khi có ít nhất một việc con đã xong và không còn việc con đang mở.',
          TASK_HAS_OPEN_CHILDREN: 'Hãy hoàn thành hoặc hủy các việc con đang mở trước.',
          TASK_HAS_CHILDREN: 'Hãy xóa các việc con của công việc này trước.',
          PARENT_FROZEN: 'Công việc cha đã hoàn thành hoặc đã hủy nên không nhận thêm việc con.',
          HIERARCHY_CYCLE: 'Không thể đặt một công việc dưới chính nó hoặc dưới việc con của nó.',
          HIERARCHY_DEPTH_EXCEEDED: 'Cây công việc sẽ quá sâu (tối đa 64 cấp).',
        }
        for (const [code, text] of Object.entries(texts)) {
          const err = new api.ApiError(409, code, 'x')
          expectEqual(errors.taskErrorMessageOf(err), text, code + ' text')
          expectEqual(errors.isStaleVersionError(err), false, code + ' is not a stale copy')
        }
        expectEqual(
          errors.isStaleVersionError(new api.ApiError(409, 'STALE_VERSION', 'x')),
          true,
          'STALE_VERSION still stale',
        )
        expectEqual(
          errors.isStaleVersionError(new api.ApiError(409, 'DATA_CONFLICT', 'x')),
          true,
          'other 409 unchanged',
        )

        expectEqual(JSON.stringify(h.levelFilters([])), '{"rootOnly":true}', 'root level')
        const path = [
          { id: 1, title: 'A' },
          { id: 2, title: 'B' },
        ]
        expectEqual(JSON.stringify(h.levelFilters(path)), '{"parentTaskId":2}', 'child level')
        expectEqual(h.enterLevel(path, { id: 3, title: 'C' }).length, 3, 'enter level')
        expectEqual(path.length, 2, 'path not mutated')
        const fromServer = h.ancestorPathOf(
          {
            parentTaskId: 2,
            ancestors: [
              { id: 2, title: 'B' },
              { id: 1, title: 'A' },
            ],
          },
          [],
        )
        expectEqual(fromServer.map((a) => a.title).join('>'), 'A>B', 'ancestors root first')
        expectEqual(
          h.ancestorPathOf({ parentTaskId: 2, ancestors: null }, path).length,
          2,
          'list item uses the drill-down path',
        )
        expectEqual(
          h.ancestorPathOf({ parentTaskId: 7, ancestors: null }, path).length,
          0,
          'unknown parent: no wrong path',
        )
        expectEqual(
          h.ancestorPathOf({ parentTaskId: null, ancestors: null }, path).length,
          0,
          'root',
        )
        expectEqual(h.canAddSubtask({ status: 'IN_PROGRESS' }), true, 'open task takes children')
        expectEqual(h.canAddSubtask({ status: 'COMPLETED' }), false, 'completed is frozen')
        expectEqual(h.canAddSubtask({ status: 'CANCELLED' }), false, 'cancelled is frozen')
        const candidates = h.moveCandidates(
          [
            { id: 9, status: 'TODO' },
            { id: 10, status: 'COMPLETED' },
            { id: 11, status: 'IN_PROGRESS' },
          ],
          { id: 9 },
        )
        expectEqual(candidates.map((c) => c.id).join(','), '11', 'no self, no frozen parent')
      },
    )
  } finally {
    await server.close()
  }

  const custom = await startVite('http://api.example.test/api/v1')
  try {
    await check('T9b', 'VITE_API_BASE_URL is honoured', async () => {
      reset()
      const { api } = await load(custom)
      useFakeFetch(() => json(200, { success: true, data: null }))
      await api.apiRequest('/users/me')
      expectEqual(calls[0].url, 'http://api.example.test/api/v1/users/me', 'URL')
    })
  } finally {
    await custom.close()
  }
}

// ---------- I2–I3: real fetch through a base URL (e.g. the Vite dev proxy) ----------

async function integrationChecks(base) {
  const token = process.env.PLANWISE_CHECK_TOKEN ?? ''
  const email = process.env.PLANWISE_CHECK_EMAIL ?? ''
  if (!token || !email)
    throw new Error('PLANWISE_CHECK_TOKEN and PLANWISE_CHECK_EMAIL are required')
  globalThis.fetch = realFetch
  const server = await startVite(base)
  try {
    await check('I2', `GET ${base}/users/me with a valid token returns the user`, async () => {
      reset({ [KEY]: token })
      const { api } = await load(server)
      const me = await api.apiRequest('/users/me')
      expectEqual(me?.email, email, 'email')
      expectEqual(store.get(KEY) === token, true, 'token kept')
    })

    await check('I3', 'a tampered token gets 401 and the session is cleared', async () => {
      const tampered = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA')
      reset({ [KEY]: tampered })
      const { api } = await load(server)
      await expectApiError(api.apiRequest('/users/me'), 401, 'UNAUTHENTICATED')
      expectEqual(store.has(KEY), false, 'token present')
    })
  } finally {
    await server.close()
  }
}

// ---------- main ----------

const baseIndex = process.argv.indexOf('--base')
if (baseIndex !== -1) {
  await integrationChecks(process.argv[baseIndex + 1])
} else {
  await unitChecks()
}
const failed = results.filter((r) => !r.ok).length
console.log(`${results.length - failed}/${results.length} passed`)
process.exitCode = failed === 0 ? 0 : 1
