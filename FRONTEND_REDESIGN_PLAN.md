# FRONTEND_REDESIGN_PLAN.md — Planwise Frontend Redesign Tracker

- **Branch:** `feature/frontend-ui-refactor` (branched from `develop` @ `63fff17`)
- **Baseline Checks (before redesign):**
  - `npm run build` (`tsc -b && vite build`): PASSED (bundle `846.13 kB`)
  - `npm run lint`: PASSED
  - `npm run format:check`: PASSED
  - `npm run check:theme`: PASSED (13/13)
  - `npm run check:api-client`: PASSED (191/191)
- **Approved Dependencies:**
  - Added: `@fontsource-variable/noto-sans`, `i18next`, `react-i18next`, `i18next-browser-languagedetector`, `sonner`
  - Preserved: Existing `{token, epoch}` stores, `apiRequest`, `zoned-time.ts`, `CalendarGrid`

## Phase Status

| Phase | Scope | Status | Notes |
|---|---|---|---|
| Phase 1 | Read-only baseline audit & architecture plan | `DONE` | Approved by TV1 (`cho phép`) |
| Phase 2 | Design system, Logo/Favicon, i18n (`en`/`vi`), Auth redesign, Dashboard & Schedule sample redesign | `DONE` | Passed `build`, `lint`, `format:check`, `check:theme` (13/13), `check:api-client` (197/197); awaiting TV1 review |
| Phase 3 | Shared foundation (`AppLayout`, `SidebarNav`, `UserMenu`, `Skeleton`, `Dialog`, `Toaster`) | `DONE` | Passed `build`, `lint`, `format:check`, `check:theme` (13/13), `check:api-client` (197/197); awaiting TV1 review |
| Phase 4 | Remaining pages (`/tasks`, `/ai`, `/settings`, `/notifications`, `*`) | `DONE` | Passed `build`, `lint`, `format:check`, `check:theme` (13/13), `check:api-client` (197/197); awaiting TV1 review |
| Phase 5 | Complex collaboration pages (`/groups/**`, `/groups/inbox`, `/groups/invitations*`) | `DONE` | Passed `build`, `lint`, `format:check`, `check:theme` (13/13), `check:api-client` (197/197); awaiting TV1 review |
| Phase 6 | Responsive, Accessibility (WCAG 2.2 AA), Code-splitting (`React.lazy`) | `DONE` | Route-level `React.lazy` + `Suspense`; 0 raw palette colors; `build`/`lint`/`check:theme`/`check:api-client` PASSED |
| Phase 7 | Comprehensive QA & 14-bug regression verification | `PENDING` | Next phase pending approval |
| Phase 8 | Final verification & official demo | `PENDING` | — |

## Key Decisions
1. **Visual Reference:** Login screenshot drives the ambient lavender/white palette, soft glass auth card, rounded geometry, pill primary CTA, and blue-to-violet gradient accent.
2. **Brand Asset:** Official Planwise logo (calendar + orbital AI circuit + `Planwise` + `AI Smart Scheduling` on auth) overrides the screenshot's placeholder logo/tagline.
3. **Bilingual Scope:** Strictly `en` (English) and `vi` (Tiếng Việt) with flag selector; no Japanese or other languages.
   - **Known limit (review 2026-12-03, TV1 chose to defer):** English is partial. Translated: layouts, auth pages, page headers and the main page bodies listed in Phases 2–5. Still hard-coded Vietnamese: dialogs and forms (tasks, schedule, groups, assignments, availability), `CalendarGrid`/`CalendarAgenda`, `features/*/errors.ts` messages, labels in `nav.ts`/`labels.ts`. In English mode these parts stay Vietnamese. Follow-up: translate them per feature after the demo.
4. **Auth Controls:** Preserve all backend-supported fields (including password confirmation on `/register` and `/reset-password`); omit unsupported controls (no "Remember me" checkbox, no theme toggle on auth pages).
5. **Architecture Protection:** Keep all existing API clients, `{token, epoch}` stores, timezone/DST logic, and `check:api-client` contracts intact.
