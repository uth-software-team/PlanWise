# Schedule lock order and writer coverage (WP-5)

Status: implemented on `feature/task-update-conflicts` (V19). Evidence is the PostgreSQL tests named below
(`./gradlew pgTest`, real Testcontainers PostgreSQL 16, deterministic coordination through `PgLockCoordinator`).

## Final lock order

```
1  group row               FOR SHARE (FOR UPDATE: membership mutations, task cancel, Group Task update)
2  assignment rows         id ascending; FOR UPDATE (FOR SHARE for Confirm)
3  owner schedule lock     schedule_owner_locks row, user id ascending, FOR UPDATE            <- new in WP-5
4  the owner's proposal    FOR UPDATE
5  session rows            written by the lifecycle commands before the task row
6  task row                FOR UPDATE
```

A command never takes an earlier-ranked lock while it holds a later-ranked one. Not every command takes every rank:

| Path | Locks it takes, in order |
|---|---|
| Confirm | group S, assignments S, owner lock, proposal; reads the task rows without a lock; writes sessions last |
| Generate (PR-T05, F1) | owner lock, then the owner's draft (cancelled as superseded); reads tasks, inputs and committed sessions without a lock; inserts the new draft and its sessions. No group or assignment lock |
| Complete / Cancel / Revoke / membership end (`invalidateForEndedAssignment`) | group, assignment, owner lock, proposal, session rows, task row |
| Complete Session | group S, assignment, owner lock, session row |
| Group Task update (PUT) | group **X**, effective assignment, owner lock of the current eligible recipient, task row; reads sessions without a lock |
| Accept | group S, assignment, task row (compares `taskVersion`) |
| Reassign / create | group S, assignment, (task row only for an IN_PROGRESS task) |
| Create a group subtask (PR-T04) | group **X**, the parent's in-effect assignment, owner lock, proposal, session rows (Q5 release of the first child), then the child task row and assignment |
| AS-03 complete of a parent (PR-T04, A′) | group **X** (chosen up front, rechecked under the lock), then as Complete |
| Personal subtask create / move (PR-T03) | owner lock, task rows, then the owner's draft and session rows (Q5 release); documented exception, safe under the owner lock |
| Fixed Event, availability, timezone | owner lock only (then reads; conflict rows and one notification) |
| Personal task update (deadline or estimate) | owner lock, task row |
| Group event create / respond / cancel (`GroupEventServiceImpl`) | group S (membership removal takes group X, so it excludes them), owner locks of the organizer and invitees (user id ascending, `ScheduleApi.lockOwnersForSourceWrite`), event row, invitee rows (user id ascending); no proposal, session or task row. Create reserves its idempotency key with `INSERT ... ON CONFLICT DO NOTHING` after the group lock, so identical concurrent creates serialize and a rollback releases the key |
| Membership end -> event invitations (`GroupMembershipEndListener`) | already under group X: owner locks, event rows, invitee rows of the member's future PENDING/ACCEPTED invitations set to WITHDRAWN |
| Personal task soft delete (QA BUG-09) | owner lock, task row, proposal (the owner's draft), session rows |
| Manual place / move / create task with session (E1, `ManualScheduleService`) | group S and assignment S (`lockForConfirm`, group tasks only), owner lock, then the session row FOR UPDATE (move); a new personal task has no lock to take. No proposal row: a MANUAL session never belongs to a draft |
| Confirm with a selected set and replacements (E2) | as Confirm (group S, assignments S, owner lock, proposal), then the committed sessions named by `replacements` FOR UPDATE by id ascending (rank 5, after the proposal); unselected draft sessions are written last |
| Personal event create / update / delete, scoped edit or delete of a series (E1) | owner lock only (`FixedEventService`), then the event, exception and history rows; revalidation of CONFIRMED sessions in the same transaction |

### The owner lock

* One row per owner in `schedule_owner_locks` (V19 backfills every user). First use of a missing row:
  `INSERT ... ON CONFLICT DO NOTHING` followed by `SELECT ... FOR UPDATE`, in the caller's transaction (PostgreSQL, and
  H2 in PostgreSQL mode: verified on H2 2.4.240). A concurrent first use waits for the other inserter's commit or
  rollback, like any lock of this rank; it cannot form a cycle because every taker acquires it after ranks 1-2 and
  before ranks 4-6.
* It works whether or not the owner has a draft. Locking only the draft row cannot close the race: a writer that
  sees no draft locks nothing, a draft created and confirmed meanwhile validated the old inputs.
* A caller takes it before it writes any column of the owner's `users` row (`ProfileServiceImpl`), so the foreign key
  check of a first-use insert never waits on the caller's own locks.
* Generate takes it first, before it reads any input or the owner's draft (task hierarchy F1, PR-T05): it no longer
  reads the inputs while a writer that takes this lock (the rows of the table below, plus personal task status change,
  create-with-parent and move) is between its write and its commit, so it never creates a draft holding a task that a
  concurrent delete or child create (Q5) is removing from scheduling. Writers without the owner lock (a new root task,
  Accept, assignment create or reassign) are still read without it; Confirm checks every input again (HC-08). Two
  Generates of one owner are serialized on it; the active-draft unique index retry is only a fallback. Trade-off
  accepted by TV1 (review T05): Generate holds the lock for its whole transaction (engine run included), so the
  owner's other writers and Confirm wait for it. Edit session and discard do not take it: they
  only change or discard a PROPOSED draft, and Confirm reads the inputs again under the lock.
* More than one owner: `ScheduleOwnerLockService.lock` sorts ascending (used by `GroupEventServiceImpl` and `GroupMembershipEndListener` via `ScheduleApi.lockOwnersForSourceWrite`).

### Why the personal task delete can take the task row before the proposal

Every path that locks both a proposal and a task row (Confirm, `invalidateForEndedAssignment`, the delete) takes the
owner lock first, so for one owner they are serialized on it and never hold crossing locks. Generate, edit session
and discard lock the proposal but never a task row. Proved in `TaskDeleteSchedulePgTests` (both commit orders with
Confirm, and Confirm of a draft created after the delete started).

### Why the Group Task update can use `owner -> task` while completion uses `owner -> proposal -> sessions -> task`

Both end on the task row, and the update never takes the proposal or session rows, so they never hold crossing
locks. The update additionally holds the group `FOR UPDATE`, which excludes every command that takes the group
`SHARE` (Accept, Decline, Revoke, Reassign, Complete, membership changes), so the effective assignment cannot change
under it. Proved in `GroupTaskUpdatePgTests` (Update vs Accept, Reassign and Completion, both commit orders).

## Writer coverage and evidence

| Writer | Takes the owner lock | Revalidates / records conflicts | Evidence (`pgTest`) |
|---|---|---|---|
| Confirm | yes | rejects an invalid batch (409 `CONSTRAINT_VIOLATION`) | `ConfirmVsSourceWritersPgTests`, `ConfirmEligibilityRacePgTests` |
| Fixed Event create / update / delete | yes | yes (`FIXED_EVENT`) | `ConfirmVsSourceWritersPgTests` (both orders), `ScheduleConflictLifecyclePgTests` |
| Availability create / update / delete | yes | yes (`AVAILABILITY`) | `ConfirmVsSourceWritersPgTests` (both orders) |
| Timezone (profile update) | yes | yes (`TIMEZONE`, HC-04) | `ConfirmVsSourceWritersPgTests` (both orders) |
| Personal Task deadline or estimate | yes | yes (`TASK_UPDATE`) | `ConfirmVsSourceWritersPgTests` (both orders) |
| Group Task deadline or estimate (PUT) | yes (recipient) | yes (`TASK_UPDATE`), ACCEPTED recipient only | `GroupTaskUpdatePgTests` |
| Personal Task soft delete (QA BUG-09) | yes | cancels CONFIRMED sessions with `end_at > now` and a draft holding the task (`TASK_DELETED`), resolves their conflicts | `TaskDeleteSchedulePgTests` |
| Manual place / move (E1) | yes (before the session row) | advisory warnings in the response; conflicts of a moved session are resolved | `ManualAndSelectedConfirmPgTests` (both orders against Confirm, two moves with one version) |
| Personal event series write (E1) | yes | yes (`FIXED_EVENT`), overlap with other items is a warning only | `ManualAndSelectedConfirmPgTests` (both orders against Confirm) |
| Selected Confirm and replacement (E2) | yes | rejects an invalid selected set as a whole; the replaced sessions are CANCELLED (`REPLACED`) with their old times | `ManualAndSelectedConfirmPgTests` (stale target version, replaced session moved concurrently, foreign target, subset atomicity) |
| `invalidateForEndedAssignment`, Complete Session | yes | resolves the conflicts of the ended sessions | `ConfirmEligibilityRacePgTests`, `ScheduleConflictLifecyclePgTests` |
| Generate (PR-T05, F1) | yes (first, then the draft) | n/a (produces a PROPOSED draft only) | `GenerateOwnerLockPgTests` (personal child create and delete, both orders) |
| First use of the lock row | n/a | n/a | `ConfirmVsSourceWritersPgTests` (two concurrent first users, rollback of the first, no draft, caller holding other locks) |

Not covered on purpose (WP-5 does not change it): status change of a personal Task. The former limitation of the soft
delete (a Generate running with a delete could create a draft holding the deleted task) is closed by PR-T05: Generate
takes the owner lock.

## Conflict lifecycle

* `schedule_conflicts`: one row per (session, reason) occurrence, `ACTIVE` until a revalidation no longer finds it
  (or the session was cancelled / completed / ended), then `RESOLVED`; a recurrence is a new row. Unique partial index
  `(session_id, reason_code) WHERE status = 'ACTIVE'`.
* A revalidation (`ScheduleImpactService.revalidate`) validates the owner's CONFIRMED sessions with `end_at > now`, one
  session at a time through `ConstraintValidator` (no self overlap, HC-05 not applied to a session that started), and
  HC-07 per task over the committed sessions in start order. The limit is the assignment `budget_minutes` when it has
  one (never rewritten by a task edit), otherwise the task estimate. Sessions are never moved.
* One `SCHEDULE_CONFLICT` notification per revalidation that creates at least one occurrence; event key
  `SCHEDULE_CONFLICT:SCHEDULE_CONFLICT:<first new conflict id>`. Repeated validation of existing conflicts sends
  nothing; reading a notification never touches a conflict.
* Read: `GET /v1/schedules/conflicts/{id}` (owner only, 404 otherwise, RESOLVED stays readable) and
  `conflicts[]` (ACTIVE only) in `GET /v1/calendar`.

## Javadoc alignment

The Javadocs of `AssignmentService`, `AssignmentServiceImpl`, `AssignmentApi`/`ScheduleApi`, `TaskApi` and
`ScheduleService` said `proposal -> task -> session rows`. The code of every lifecycle command takes the session rows
before the task row (`invalidateForEndedAssignment`, then `transitionGroupTask`), Confirm reads the task unlocked and
the update takes neither proposal nor sessions. The Javadocs now describe the code; no acquisition order was changed
and no lock cycle was found. **`Code/backend/CLAUDE.md` D17 still says `proposal -> task row -> session rows` and
lists Fixed Event, availability and profile/timezone writes as excluded: TV1 to update it (team decision file).**

## E1/E2 additions (manual scheduling, events, selected Confirm)

* Migration V22. `schedule_sessions.proposal_id` is nullable: a MANUAL session has no draft (check constraints:
  MANUAL needs a NULL proposal and manual intent, ENGINE needs a proposal, a draftless session is never PROPOSED).
  `manual_intent` is durable and also set when a confirmed ENGINE session is moved. Assignment provenance
  (`assignment_id`) is written for group-task sessions and never changed by a move.
* Generate, Confirm and revalidation already read CONFIRMED sessions as busy time, so MANUAL sessions are protected
  without a new rule; personal events and accepted group events reach all of them through one expansion
  (`FixedEventService.occurrencesOf`, then `AvailabilityService.fixedEventOccurrences` / `CalendarService.busyIntervals`).
* Selected Confirm: unselected draft sessions become CANCELLED (`NOT_SELECTED`). Only CONFIRMED and COMPLETED sessions use
  up a task's time, so the unscheduled duration is never lost. Replacement targets are cancelled (`REPLACED`).
* Remaining limitation (unchanged class): alternatives take no owner lock, they only read. Generate takes it since
  PR-T05 (F1).
