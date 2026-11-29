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
  return { api, auth, session, redirect, groups, groupsApi, groupLabels, zoned, aiDraft, aiApi }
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
    calls.push({ url: String(url), auth, method, body: init.body })
    return respond({ url: String(url), auth, method })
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
const memberCreated = () =>
  json(201, { success: true, data: { userId: 9, role: 'MEMBER', status: 'ACTIVE' } })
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
    const isPost = (req) => req.method === 'POST' && req.url.endsWith('/groups/7/members')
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
          if (isPost(req)) return memberCreated()
          if (isGet(req)) {
            gets += 1
            return gets === 1 ? firstGet.promise : groupBody('G', ['a@x', 'b@x'])
          }
          return json(500, { success: false })
        })
        try {
          groups.openGroup(7)
          await settle()
          expectEqual((await groups.addMember('b@x')).status, 'ok', 'add result')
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
            const pending = groups.addMember('c@x')
            auth.setToken('fake-b')
            await settle()
            const fetchCount = calls.length
            const counter = groups.getLoadCounter()
            postA.release(outcome === 'success' ? memberCreated() : forbidden())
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
          const pending = groups.addMember('b@x')
          groups.closeGroup()
          groups.openGroup(7)
          await settle()
          post.release(memberCreated())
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
            if (isPost(req)) return memberCreated()
            gets += 1
            return gets === 1 ? groupBody('G', ['a@x']) : reloadGet.promise
          })
          try {
            groups.openGroup(7)
            await settle()
            const pending = groups.addMember('b@x')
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
            return posts === 1 ? firstPost.promise : memberCreated()
          }
          gets += 1
          return gets === 2 ? reloadGet.promise : groupBody('G', ['a@x'])
        })
        try {
          groups.openGroup(7)
          await settle()
          const first = groups.addMember('x@x')
          expectEqual(
            (await groups.addMember('y@x')).status,
            'busy',
            'second add while POST pending',
          )
          expectEqual(posts, 1, 'POSTs sent')
          expectEqual(
            groups.getGroupDetailSnapshot().pendingWrite,
            true,
            'pendingWrite during POST',
          )
          firstPost.release(memberCreated())
          await settle()
          expectEqual(gets, 2, 'reload GET started')
          expectEqual(
            groups.getGroupDetailSnapshot().pendingWrite,
            true,
            'pendingWrite during reload',
          )
          expectEqual((await groups.addMember('y@x')).status, 'busy', 'second add during reload')
          reloadGet.release(groupBody('G', ['a@x', 'x@x']))
          expectEqual((await first).status, 'ok', 'first add result')
          expectEqual(
            groups.getGroupDetailSnapshot().pendingWrite,
            false,
            'pendingWrite after reload',
          )
          expectEqual((await groups.addMember('y@x')).status, 'ok', 'second add afterwards')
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
