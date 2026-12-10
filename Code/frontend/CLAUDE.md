# CLAUDE.md — Frontend (Code/frontend)

General rules (approval workflow, git, security, source of truth) are in the root `CLAUDE.md`. This file adds frontend rules.

## Status
**Scaffolded (FE-00) + router/layout/auth guard (FE-01) + API client, 401 handling and OpenAPI types (FE-02) + login/register/profile (FE-AU) + groups list/create/detail/members, transfer, leave, remove (FE-GR-01a/01b) + brand logo, Light/Dark/System theme and semantic status tokens (UI-01 P0) + AI assistant chat (FE-AI, phase 1) + availability rules & fixed events (FE-AV-01/02) + forgot/reset password (FE-AU-04) + email verification (FE-AU-05) + group BUSY/FREE grid (FE-GA).** Vite + React + strict TypeScript + Tailwind CSS v4 + shadcn/ui + ESLint + Prettier + React Router.
Base UI on the approved API contract, not guesses.

## Runtime
- Node: version in `.nvmrc` (single source; CI reads it). npm: `packageManager` in `package.json`.
- Commit `package-lock.json`; CI installs with `npm ci`.

## Stack
React, TypeScript (strict), Vite, Tailwind CSS, shadcn/ui, ESLint, Prettier. Responsive web app.
Don't add other UI/state libraries without approval.

## Direct dependencies (keep in sync with package.json)
- Runtime: `react`, `react-dom`, `react-router-dom`, `class-variance-authority`, `lucide-react`, `cn` (pinned 0.5.2), `radix-ui` (pinned 1.8.1), `@fontsource-variable/noto-sans` (self-hosted Noto Sans, OFL-1.1, imported once in `main.tsx`), `i18next`, `react-i18next`, `i18next-browser-languagedetector` (vi/en, `src/i18n`), `sonner` (toasts, `<Toaster>` in `main.tsx`); the last five approved by TV1 for the FE redesign (`FRONTEND_REDESIGN_PLAN.md`).
- Dev: `vite`, `@vitejs/plugin-react`, `typescript`, `@types/react`, `@types/react-dom`, `@types/node`, `tailwindcss`, `@tailwindcss/vite`, `tw-animate-css`, `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh`, `globals`, `prettier`, `eslint-config-prettier`, `openapi-typescript` (pinned 7.13.0).
- `openapi-typescript` 7.13.0 declares peer `typescript ^5.x`; `overrides` in `package.json` makes it use the project's TypeScript 6 (approved by TV1 for FE-02). Re-check `npm run gen:api` + `npm run build` when bumping either.

## Import conventions
- Class names: `import { cn, type ClassValue } from '@/lib/utils'` (re-exports the `cn` package). Don't import `clsx` or `tailwind-merge` directly.
- Primitives: `import { Slot } from 'radix-ui'` (unified package). Don't add `@radix-ui/*` packages.
- Variants: `cva` / `VariantProps` from `class-variance-authority`. Icons: `lucide-react`.
- shadcn CLI: `npx shadcn@4.23.0 add <name>` (pinned to the evaluated version). After adding a component, rewrite `from 'cn'` to `from '@/lib/utils'`, then run `npm run format` (shadcn output does not match `.prettierrc.json`).

## Commands (from package.json)
- Install: `npm ci` (use `npm install <pkg>` only for approved dependency changes)
- Dev: `npm run dev`
- Build: `npm run build` (`tsc -b` + `vite build`)
- Lint: `npm run lint` (ESLint)
- Format: `npm run format` / `npm run format:check` (Prettier)
- Add shadcn component: `npx shadcn@4.23.0 add <name>`
- API types: `npm run gen:api` regenerates `src/api/schema.d.ts` from `docs/api/openapi-v1.json` (generated, committed, ignored by ESLint/Prettier; never edit by hand). Response schemas in the snapshot have no `required`, so response fields are optional in these types.
- Theme/brand checks: `npm run check:theme` (TH1–TH8 theme store + `index.html` pre-paint script, TC token contrast light/dark, TC-cta/TS-cta brand button, TS-lang language switcher, TL logo consistency). Local only, not in CI (TV1 decision).
- API client checks: `npm run check:api-client` (T1–T24, fake fetch, no backend; T10 field errors, T11 safe redirect, T12 logout, T13 current-user store, T14–T15 group detail store, T16 AI page logic, T17 LEADER assignments, T18 forgot/reset password, T19 pending inbox store, T20 email verification, T21 accepted assignments / task status, T22 group BUSY/FREE grid, T23 tasks zone + token subscription, T24 password/email rules, T33 schedule reload/conflicts after QA v1.0.0, T36 AI assistant chat, T39 task hierarchy); `npm run check:api-client -- --base http://localhost:5173/api/v1` with `PLANWISE_CHECK_TOKEN` + `PLANWISE_CHECK_EMAIL` runs I2–I3 against a running backend.

## API client (FE-02)
- `src/lib/apiClient.ts`: `apiRequest<T>(path, init)` with base `VITE_API_BASE_URL` (default `/api/v1`); unwraps `ApiResponse.data`, throws `ApiError{status, code, conflicts, fieldErrors}`. `fieldErrors` is read only for 400 when `data` is a flat `{field: message}` map (INVALID_INPUT, INVALID_TIME_RANGE); otherwise `{}`.
- Dev proxy (`vite.config.ts`): `/api` → `http://localhost:8080`, path kept (`/api/v1/...`), so the default base works with `npm run dev`.
- A 401 for the token the request sent clears the session (`clearToken()`), checked before the body is read; the guards then go to `/login?redirect=<path>`. A late 401 for a replaced token is ignored; 403 keeps the session.

## Routes & auth guard (FE-01)
- Router: `src/app/router.tsx` (`createBrowserRouter`). Menu config: `src/app/nav.ts`. Layouts: `src/app/layouts/`. Guards and generic pages: `src/routes/`.
- Public only: `/login`, `/register`, `/register/check-email`, `/verify-email`, `/forgot-password`, `/reset-password` (`features/auth`). `PublicOnlyRoute` is the only place that decides where a signed-in user goes: `resolveRedirect(?redirect=)` from `src/lib/safe-redirect.ts` (single leading `/`, same origin after URL normalisation, not one of the public-only pages; else `/tasks`), with `replace`. Forms only call `setToken`; never navigate to `?redirect=` anywhere else (SA-13).
- Register (AU-05, TV1 2026-11-30): POST /auth/register answers 202 with one body for a new or a taken email and the account cannot sign in before confirming its email, so the page never logs in: it goes to `/register/check-email` (same query, state `{ email, justSent }`). Password (register and reset, AU-06): ≥ 8 characters, ≤ 72 bytes UTF-8, ≥ 1 uppercase letter, ≥ 1 digit, ≥ 1 special character (`passwordProblem`); email shape checked by `emailProblem` (both mirror backend `CredentialRules.java`). Register also has "Nhập lại mật khẩu", checked in the browser only (`confirmPasswordProblem`, check T24c, never sent; TV1 2026-12-03, BUG-14).
- Email verification: the emailed link is `/verify-email#token=` (fragment, never sent to a server). The page posts the token only when the user clicks "Xác nhận email" (link scanners must not confirm); 204 → `/login` with state `{ emailVerified: true }`; invalid/missing token (`isInvalidTokenLink`) → view linking to `/register/check-email`. `ResendVerification` (check-email page, and login after 403 `EMAIL_NOT_VERIFIED` for the typed address) has a 60 s cooldown like the backend and a neutral message; 429 `TOO_MANY_REQUESTS` has its own text.
- Forgot/reset password (FE-AU-04, UC-05/BR-14): `/forgot-password` always shows the same neutral message after the 202 (never reveal whether an email exists). `/reset-password?token=` sends the token only in the POST body (never stored or logged) and keeps it in the URL so a reload works (TV1 2026-11-30); 204 → `/login` with state `{ passwordReset: true }` and no query. 400 `INVALID_INPUT` with a `token` field error (`isInvalidTokenLink`) or a missing token → "invalid link" view linking to `/forgot-password`. A signed-in user opening either page is sent on by `PublicOnlyRoute` like `/login` (TV1 2026-11-30). The backend emails the link (AU-05).
- Protected (no token → `/login?redirect=<path>`): `/` → `/tasks` (default), `/overview`, `/tasks`, `/schedule`, `/groups`, `/ai`, `/notifications`, `/settings`.
- `/overview` and `/notifications` are P1 placeholders: their routes exist but they are hidden from MVP navigation (`inNav: false` in `nav.ts`), and the header has no notification bell. Routes come from `APP_PAGES`; the sidebar uses `MAIN_NAV`/`SECONDARY_NAV` (only `inNav: true`). Never build routes from the nav lists.
- `*` → 404 page.
- Token (CG-04): `src/lib/auth-token.ts`, key `planwise.accessToken` in `localStorage`. Always change it via `setToken`/`clearToken`; guards use `useHasToken()` and react to changes in this tab and other tabs (`storage` event). Guard checks presence only; an expired or invalid token is cleared by the API client on its first 401 (FE-02). It is the only token store: `apiClient` reads it through `getAuthToken` (read-only; no token setter outside `auth-token.ts`). The old key `planwise_token` is deleted and never read. Logout = `signOut()` from `features/auth/session.ts` (menu and Settings): `clearToken()` first (works offline), then a best-effort `POST /auth/logout` with the old token sent explicitly; `ProtectedRoute` then goes to `/login?redirect=<current page>`.
- Current user: `useCurrentUser()` (`features/auth/session.ts`) is bound to the stored token; a token change re-fetches `/users/me`, and GET/PUT results for an older token are dropped. After `PUT /users/me`, call `setCurrentUser(user, tokenSentWithPut)` so the user menu updates.
- Feature tasks replace a placeholder by pointing its route at `features/<module>` pages; keep paths stable.
- Detail routes under a menu path are added next to the `APP_PAGES` routes (e.g. `/groups/:groupId`); `findNavItem` keeps the parent item active.

## Groups (FE-GR-01a/01b)
- `features/groups`: `/groups` (my groups, "Tạo nhóm") and `/groups/:groupId` (info, members in backend order, "add member by email" for the LEADER only, shown once `useCurrentUser()` is ready).
- `groupDetailStore.ts` (rules B2): each request carries `{token, groupId, epoch}`; the epoch changes on open, token change and close, so late results of another page, group or account are dropped. GETs also carry a counter (newest wins). Writes: `busy` while a write and its reload are in flight; 403/404/409 reload the group before the error is shown; a result for an old context returns `stale` and changes nothing.
- Dialogs: `components/ui/dialog.tsx` is the shared Radix Dialog (focus trap, Esc, focus return, `focusFallback`). `features/groups/components/GroupDialog.tsx` is a backwards-compatible alias of it; new dialogs may use either.
- GET 403/404: no group data stays on screen, only a link back to `/groups`.
- Every write goes through `runWrite` in the store (one rule set). Transfer applies the returned `GroupResponse` (no extra GET). Leave calls `onLeft` (navigate to `/groups`) right after the 204, with nothing awaited in between; a leave that ends after the page, group or account changed never navigates.
- D16 UI: the LEADER sees "Chuyển quyền" / "Xóa" on other members; everyone sees "Rời nhóm". The leave dialog has four variants from the loaded group (`leaveVariantOf` in `labels.ts`): MEMBER; LEADER naming `successorUserId`, sent as `expectedSuccessorUserId`; LEADER who is the only ACTIVE member (`leader-last`, audit TGE-03, TV1 2026-12-08): warning that the group is left with nobody (pending invitations revoked, open group events cancelled), confirm sends no successor; LEADER without successor while other members remain (inactive accounts), no confirm. On STALE_VERSION/DATA_CONFLICT the group is reloaded and the dialog stays open with the new variant. Never compute the successor in the FE.
- `GroupDialog` returns focus to the opener, or to `focusFallback` (the "Thành viên" heading) when the opener is gone. The `destructive` button variant's focus ring is below 3:1: add `focus-visible:ring-ring` when using it.

## Pending inbox (FE-AS-02, inbox only)
- `/groups/inbox` ("Việc được giao", link on the Nhóm page; Nhóm stays active via `findNavItem`) → `features/assignments/components/PendingAssignmentsPage.tsx`. The BUSY/FREE grid is NOT part of this task (FE-GA, separate branch).
- `pendingInboxStore.ts`: `GET /assignments?status=PENDING` (no `groupId`; the backend returns only the caller's own assignments), `POST /assignments/{id}/accept|decline` with `assignment.id` (never `taskId`). Decline sends `{ reason }` trimmed; a blank reason sends nothing. Requests carry `{token, epoch}` (epoch changes on open, token change and close; stale results are dropped); GETs: newest wins, and an older GET never restores an item removed by a confirmed POST.
- A POST is sent once and never repeated. An item is removed only after a confirmed success and is `busy` (both actions disabled) during its POST. 409/404/5xx/network failure/unreadable 2xx: the item is locked and the list is reloaded with a GET; it is actionable again only if a successful reload shows it still PENDING, it shows "no longer pending" if absent, and stays locked with a GET retry if the reload fails.
- The page is remounted per token (`key`), so dialog and messages never carry over to another account. The decline dialog (`GroupDialog`) closes by itself when its item leaves the list and returns focus to the heading (`focusFallback`).

## Accepted assignments (FE-3, AS-03 / D17)
- Section "Đã nhận" under "Chờ phản hồi" on `/groups/inbox` → `components/AcceptedTasksSection.tsx` + `acceptedTasksStore.ts` (TV1 2026-11-30: on the inbox page, not `/tasks`; stacked sections, no tabs; a status choice saves at once).
- `GET /assignments?status=ACCEPTED`; `PATCH /assignments/{id}/task-status` with `{ status, version: task.taskVersion }` and `assignment.id`. Only TODO/IN_PROGRESS/COMPLETED are offered (`ASSIGNEE_TASK_STATUSES`); an item without a valid `taskVersion` or whose task is CANCELLED shows the status as text, no select.
- Same request rules as the pending inbox (`{token, epoch}`, newest GET wins, a PATCH is sent once). Confirmed PATCH → the item is replaced by the response (new version). 400/other 4xx → item unchanged (the select shows the stored status, so it snaps back). 403/404/409 (incl. `STALE_VERSION`)/5xx/network/unreadable 2xx → item locked, list reloaded by GET; locked until a successful reload.
- Accepting in "Chờ phản hồi" and the page's "Tải lại" also reload "Đã nhận" (GET only).

## Group task hierarchy (T07b, D19)
- Group list/detail read `parentTaskId` and `progress` (`groupTasksApi.ts` drops unreadable values: a bad parent id = root, a bad progress = leaf); the list stays flat (no filter), a subtask shows "Việc con của: <title>" (title from the loaded page, else `#id`), a parent shows `GroupTaskProgress` and, while open, whether it can be completed. Nothing is derived in the FE.
- LEADER "Giao việc mới" (`AssignTaskDialog`): optional "Công việc cha" select fed by the 100 newest group tasks (not COMPLETED/CANCELLED), loaded when the dialog opens; a failed load only hides it (root task). Sent as `newTask.parentTaskId` (`buildNewTask`, positive integer only).
- The six hierarchy 409 codes get their own text (`groupTaskHierarchy.ts` `hierarchyErrorText`) in the create dialog, the assignee status change ("Đã nhận") and the LEADER lifecycle actions (cancel/reopen); other errors keep their texts. History event `TASK_BECAME_PARENT` = "Trở thành công việc cha". Checked by T40.

## Tasks (FE-TK-01)
- `/tasks` → `features/tasks/components/TasksPage.tsx`: personal task list with server-side filters (`status`, `priority`, `deadlineFrom`, `deadlineTo`) and pagination.
- DTO types derive from `components['schemas']` in `@/api/schema`; status/priority/overdue badges use semantic theme tokens (never raw palette classes).
- Optimistic locking: `PUT /tasks/{id}` and `PATCH /tasks/{id}/status` send `version`; 409 `STALE_VERSION` surfaces a reload banner so the user fetches the latest version before retrying.
- Modals (`TaskFormDialog`, `TaskDetailDialog`, `DeleteTaskDialog`) use `GroupDialog` (Radix Dialog focus trap, Esc, focus return), and write/read results are guarded against token/tab context changes.
- Deadlines (form input, list, detail, filter bounds) are read and shown in the account `timezone` via `features/tasks/taskTime.ts` (`zoned-time.ts`, fallback `Asia/Ho_Chi_Minh`), never the browser zone; the form shows the zone under the deadline input; a wall-clock time skipped by DST is rejected. Filter `deadlineTo` is half-open on the backend (`deadline < deadlineTo`).
- Account switch: the page resets only through `subscribeToken` (token key only) and only when the token really differs from the bound one, so a theme change in another tab never closes an open form; the reset also clears `isDeleting`/`deleteError` (fix after review #87, T23).
- Task hierarchy (T07a, D19): drill-down, no tree widget. `levelPath` = [] lists root tasks (`rootOnly=true`), otherwise the direct children of the last task (`parentTaskId`); the breadcrumb ("Công việc gốc › …") goes back up; filters apply inside the current level; an account switch returns to the root. "Tạo công việc" on a child level and "Thêm việc con" in the detail dialog create a subtask (`parentTaskId`, no "schedule now" option); a COMPLETED/CANCELLED task offers no subtask (PARENT_FROZEN). A parent shows `TaskProgressBar` (from `progress`, never computed in the FE) and a "Việc con" button. Detail shows the ancestors root first (`ancestors` from get/create/move, else the drill-down path when it ends at the parent; pure logic in `hierarchy.ts`). "Chuyển cha" = `MoveTaskDialog`: first 100 tasks of every level (no self, no frozen task), "no parent" sends `parentTaskId: null` (`TaskMoveRequest.parentTaskId` is `number | null` in the generated type since T08a); the backend refuses cycles/depth with 409. The six hierarchy 409 codes have their own texts and are not stale copies (`isStaleVersionError` false, no reload offer). Checked by T39. Progress text (T07c, shared with group tasks: `progressText`/`progressWidth` in `hierarchy.ts`): "x/y" over the children that are not CANCELLED (same base as the backend `percent`); every child CANCELLED → `percent` null (Q2), shown as "—" with an empty bar (`TaskProgress.percent` typed `number | null` by hand). Checked by T41.

## Availability & Fixed Events (FE-AV-01/02)
- `/settings#availability` → `features/availability/components/AvailabilitySettingsPanel.tsx` (keyed by signed-in user ID so account switches get fresh state).
- Multi-day availability rule creation commits already-created rules in `finally` even if a subsequent day fails, keeping the dialog open with only remaining days selected so retries never duplicate rules.
- `ONCE` fixed events convert wall-clock inputs using the account's IANA `timezone` via `src/lib/zoned-time.ts` (fallback `Asia/Ho_Chi_Minh`) and display the active timezone next to the inputs.
- Modals use `GroupDialog` (Radix Dialog focus trap, Esc, focus return), and `SESSION_AFFECTED` warnings use semantic `warning` tokens.

## Group BUSY/FREE (FE-GA, flow 6)
- `GroupAvailabilityPanel` on `/groups/:groupId`, shown to every member (backend `requireMember`). `GET /groups/{id}/availability?start&end` returns only `userId` + `startAt`/`endAt`; never show anything else about a member's calendar.
- Week = [Monday 00:00, next Monday 00:00) in the account `timezone` (TV1 2026-11-30, Q-GA2: like `/ai` and fixed events, never the browser zone): `useCurrentUser().timezone` → `resolveTimeZone` (fallback `Asia/Ho_Chi_Minh`) → `openAvailability(groupId, now, zone)`. Days are civil dates `YYYY-MM-DD` (`availability.ts`); day starts come from `fromZonedLocalInput`, so a DST day keeps its real length; the zone is shown next to the week label. `groupAvailabilityStore.ts` follows B2 (`{token, groupId, epoch}`, newest GET wins); changing the week clears the grid at once; 403/404 clear it, other errors keep the last data.

## Personal schedule (FIX-04)
- `/schedule` → `features/schedule`. Every day, hour, query boundary, Generate default and Edit field is read and shown in the account `timezone` (never the browser zone); pure logic is in `calendarTime.ts`, checked by T25.
- Zone: `resolveZoneState(useCurrentUser())`. Profile loading → wait (no request); profile failed → error + Retry, never a default zone; profile ready but no valid zone → `Asia/Ho_Chi_Minh` with a note (backend fallback). Calendar is requested only through `controller.setRange(start, end, zone)`; `clearRange()` (no zone, Retry) drops the range and makes pending requests stale, and Refresh / account sync send no request while the range is unset.
- Guard: `CalendarResponse.timezone` must equal the zone the range was computed for; missing, invalid or different → nothing is shown, manual "Thử lại" only (it clears the range, calls `reloadCurrentUser()` once, and the page effect requests Calendar once when the profile is ready; never call `refresh()` right after `reloadCurrentUser()`, which returns void).
- Display: backend-expanded `fixedEvents` (ONCE/WEEKLY, keyed by ID + start instant) are cut per civil day with `[start, end)` (an item ending at midnight is not on the next day; ONCE may cross midnight, sessions may not: HC-04). Grid 06:00–24:00; anything before 06:00 is a visible chip with title and full time; `CalendarAgenda` lists every item (overlaps too). Only PROPOSED sessions open the edit form; fixed events and committed sessions are read-only.
- DST: block top = wall-clock minute of the start, height = real elapsed time (never negative). A day that changes offset or is not 24 h gets a "Đổi giờ" indicator; its agenda rows, and any ambiguous grid block, show both offsets and the elapsed duration. A slice that crosses an offset change (`crossesOffset`) is NOT drawn as a timed block (its bottom edge would imply a wrong end time): it is shown by the day indicator and its agenda row only (a chip too if it starts before 06:00). Items that do not cross keep their normal blocks.
- Forms (`resolveFormInput`): a field that still shows its original value keeps its original instant; a changed missing local time is rejected; a changed repeated one takes the first occurrence and shows its offset (`zonedLocalInstants` in `zoned-time.ts`).
- Refused writes (QA BUG-02): Edit, Delete and Discard answered 404 or 409 `STALE_VERSION`/`DATA_CONFLICT` re-read only `GET /schedules/proposals/{id}` of the proposal on screen (never resend the write); a PROPOSED answer replaces it, any other status or 404 drops it with a message and reloads Calendar. The edit form always shows the session as it is in the proposal on screen and closes when the session is gone.
- Conflicts: `state.conflicts` = last rejected Confirm (cleared by the next successful Calendar load); `sessionConflicts` = last rejected edit, listed in the edit form (QA BUG-03); Calendar `conflicts` = ACTIVE server conflicts. A failed Calendar load keeps the last ACTIVE list of the same range and zone, marked outdated, never shown as resolved (QA BUG-08).

## AI assistant (FE-AI, assistant phase 1)
- `/ai` → `features/ai/components/AiAssistantPage.tsx`: read-only multi-turn chat (TV1 2026-12-03, phase 1; replaces the 2026-11-29 one-shot parse layout). `POST /ai/assistant/chat` (`sendAssistantMessage` in `features/ai/api/aiApi.ts`); pure logic in `features/ai/assistant.ts`, checked by T36. `POST /ai/tasks/parse` (`parseTask`) is kept unchanged for API clients but no longer used by the page.
- The conversation lives only in page state (never stored); a token change clears it, "Cuộc trò chuyện mới" too. History grows only on success. Sent back: USER text; ADVICE text verbatim with `issuedAt` + `signature` (backend checks origin, account and 24 h expiry); DATA answers (personal data written by the backend) only as their `data` reference, never their text. `context` from the last answer is sent back as is.
- Limits mirror backend `AssistantLimits`: question ≤ 1000 code points (blank blocked), ≤ 20 messages and ≤ 12000 code points of text per request. `trimHistory` keeps the new question and drops the oldest whole question–answer pairs.
- 400 naming `messages*`/`context*` → offer a new conversation (an old answer expired or was changed). 429/503/network → message, history and typed text kept; "Nhập thủ công" opens an empty form. Hint under the input: no passwords/ID numbers/sensitive data.
- A `taskDraft` answer opens `TaskDraftForm` (`features/ai/draft.ts`); priority and category have no default and must be picked; `estimatedDurationGuessed` shows a hint until the duration is edited. Save = `POST /tasks` (`createTask`); nothing is saved without "Lưu". No new draft while a save is in flight.
- Deadline is shown and read in the account `timezone` (`src/lib/zoned-time.ts`, fallback `Asia/Ho_Chi_Minh`); never the browser zone. `createRequestGuard()`: newest request wins and the token must be unchanged.
- Manual real-Gemini acceptance: `docs/qa/ai-assistant-phase1-acceptance.md`.

## Brand & theme (UI-01)
- One logo: `src/components/brand/Logo.tsx` (`Logo`, `LogoMark`), approved by TV1 2026-11-29, redrawn in the FE redesign (`FRONTEND_REDESIGN_PLAN.md`, Key Decision 2). Wordmark "Planwise"; tagline "AI Smart Scheduling" only on login/register and in `<title>`. `public/favicon.svg` draws the same mark (TL1 checks it). Never draw a page-specific logo; `app/layouts/BrandMark.tsx` only wraps `Logo`.
- Theme: `src/lib/theme.ts` (`light | dark | system`, key `planwise.theme`, storage errors → `system`, follows the OS and other tabs). `initTheme()` runs in `main.tsx`; `index.html` `script#theme-init` applies the class before first paint and must match `theme.ts` (TH8). The switch is "Giao diện" in `UserMenu`.
- Status colours: use `success`, `warning`, `destructive` (+ `-foreground`, `-soft`, `-soft-foreground`, `-border`) tokens, never raw `amber/emerald/rose/slate-*`. Brand tokens: `brand-blue/indigo/violet/ink`, `brand-surface-*` (auth panel, same in both themes).
- Dark mode is not complete app-wide: `SchedulePage.tsx` and the open #60/#62/fe-assignments UIs still use raw colours (follow-ups UI-01-F1..F4 in `docs/PROJECT_STATE.md`).

## Design & accessibility
- Selects: use `components/ui/native-select.tsx` (`NativeSelect`), not a raw `<select>`. Grids: write `grid grid-cols-1 …` (a `grid` without a base column track overflows on mobile). Calendar grid slot buttons are `aria-hidden`, `tabIndex=-1` (keyboard path is the agenda and the page buttons).
- Team design (`PlanWise Document/PlanWise AI Web Design/`) is the source of truth. Theme tokens (indigo) live in `src/index.css`; use semantic classes (`bg-primary`, `text-muted-foreground`, …), not raw colors, inside the app shell.
- Page title (UI-02): every app page starts with `components/layout/PageHeader` (eyebrow, h1 `id="page-title"` `text-3xl font-bold`, description, actions bottom-right) inside `mx-auto w-full max-w-6xl`. The header shows the breadcrumb "Không gian cá nhân › <page>" from `findNavItem`. The auth panel preview (`app/layouts/AuthShowcase.tsx`) is decorative (`aria-hidden`).
- Contrast: text ≥ 4.5:1, focus ring and UI boundaries ≥ 3:1. Focus rings are solid `ring-ring` (not `/50`).
- Brand CTA (UI/UX audit Phase 1, A11Y-01, TV1 2026-12-10 option A): use `<Button variant="brand">` (gradient on the theme-invariant `brand-surface-*` stops, white text ≥ 4.5:1 in both themes); keep only size/shape classes at the call site. Never hand-write a `brand-blue/indigo/violet` gradient with `text-white` (their dark-mode values are light tints); `check:theme` TC-cta/TS-cta enforce it (the aria-hidden `AuthShowcase` preview is exempt). `bg-white`/`text-white` only on theme-invariant brand surfaces (TS-lang checks `LanguageSwitcher`).
- Dialog height (RESP-01): `components/ui/dialog.tsx` caps the dialog at `100dvh - 2rem` and scrolls its body; don't add per-dialog `max-h-[…vh] overflow-y-auto` wrappers. An absolutely positioned dropdown inside a dialog scrolls with the body.
- Labels (A11Y-03): every control has a programmatic name (`<Label htmlFor>` + `id`, `useId()` for components that can render twice); a row of choice buttons is `role="group"` + `aria-labelledby` and each button has `aria-pressed`.
- Keyboard: skip link to `#main-content`, visible `focus-visible` rings, touch targets ≥ 44px on nav and header buttons.
- Local edits to shadcn files (re-apply if a component is re-added with the CLI): `button.tsx` focus ring `ring-ring` instead of `ring-ring/50`, `cursor-pointer`, `active:translate-y-px`, 150 ms colour transitions, `shadow-xs` on default/destructive, the destructive variant uses the solid app ring (UI-01), and the extra `brand` variant (UI/UX audit Phase 1, below); `input.tsx` focus ring `ring-ring` and border `border-muted-foreground/70` instead of `border-input` (boundary ≥ 3:1 on white), `hover:border-foreground/60`; `dropdown-menu.tsx` `DropdownMenuItem` and `DropdownMenuRadioItem` add `focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring` (inset keyboard focus ring).
- i18n: `src/i18n` (`vi` default/fallback, `en`; key `planwise.lang`; `LanguageSwitcher` in header and auth layout). Keep `locales/vi.ts` and `locales/en.ts` key sets identical. All UI text goes through `t()` (components, via `useTranslation`) or the `i18next` singleton `i18n.t()` (non-React modules: stores, labels, error maps; label maps are getters, constants that need text are functions). Keys are namespaced `ns.key`. Dates: `formatInstant(iso, zone)` in `src/lib/datetime.ts` (account zone, vi `18:05 03/12/2026`, en `03/12/2026, 18:05`); never format with a local `toLocaleString`. Network error text: `networkMessage()` in `src/i18n/messages.ts`. `check:api-client` preloads i18n in `vi` (T37).
- Route pages are code-split in `src/app/lazyPages.tsx` (`React.lazy` + `RouteFallback`); `router.tsx` defines no components (react-refresh rule).
- `ui-ux-pro-max` skill: guidance only; see `.claude/skills/ui-ux-pro-max/UPSTREAM.md` for usage rules.

## Structure & Conventions
- Feature-based folders (e.g. `features/tasks`, `features/schedule`, `features/teams`).
- Components: PascalCase. Variables/functions: camelCase.
- Strict typing; no loose `any`. Types mirror backend DTOs.
- API client separated from UI components; base path `/api/v1`.
- Every data view handles Loading, Empty, Error, and Success states.
- ESLint + Prettier clean before proposing merge.

## UI Rules from Business Logic
- Task priority: LOW, MEDIUM, HIGH, URGENT. Status: TODO, IN_PROGRESS, COMPLETED, CANCELLED. Overdue is computed, not a status.
- Schedule: PROPOSED sessions are shown as suggestions; user must explicitly confirm. CONFIRMED sessions are protected. Show conflict info when the backend reports insufficient time.
- Assignment: PENDING / ACCEPTED / DECLINED / REVOKED, separate from task status. Declining requires a reason input.
- Privacy: leaders see only BUSY/FREE for members; never display others' private task titles, notes, or event details.
- AI: show AI output as a suggestion to review/edit before saving; on AI failure, fall back to manual input.

## Security
- No secrets or API keys in frontend code or `VITE_*` vars. Never call AI providers directly from the browser.
- Store/handle auth tokens per the approved backend auth design.

## Dashboard (FE-DB, P1)
- `/overview` → `features/dashboard/components/DashboardPage.tsx`: displays 5 summary metrics (`total`, `completed`, `inProgress`, `overdue`, `dueSoon`) from `GET /v1/dashboard/summary` with Loading, Empty, Error, and Success states, semantic theme tokens, and token-change guards. Route remains hidden from MVP sidebar (`inNav: false` in `nav.ts`) until P1 gate activation.