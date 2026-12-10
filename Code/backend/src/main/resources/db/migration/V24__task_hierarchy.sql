-- V24: task hierarchy (number assigned by TV1 2026-12-09; design "Task Hierarchy v4", PR-T02). Additive only.
--  * tasks.parent_task_id: the single direct parent of a task (adjacency list). NULL = root; every existing task stays
--    a root (no backfill). Parent and child must share the same scope (same owner and group_id NULL, or the same
--    group): not checked by the database, and not checked yet by any service; enforced by the service from PR-T03.
--  * fk_tasks_parent: self reference with NO ACTION (no cascade). Tasks are only ever soft-deleted; a hard delete of a
--    row that still has children fails.
--  * ck_tasks_parent_not_self: a task is never its own parent. Longer cycles and the 64-level limit are left to the
--    service under its locks, from PR-T03 (recursive reads are bounded, so they stop even on bad data).
--  * idx_tasks_parent: every row that has a parent, deleted ones included, so the NO ACTION check of fk_tasks_parent
--    can use it too (a partial index on live rows cannot serve it). Reads of live children (child counts, progress,
--    "is a parent" checks) use it and filter deleted_at.
--  * assignment_history: the event_type CHECK is replaced by the same list plus TASK_BECAME_PARENT (Q14: the sessions
--    of a group task are released when it gets its first child). Existing rows stay valid; nothing is changed or removed.
-- lock_timeout: fail fast (and roll back the whole migration) instead of waiting forever on a lock held by another
-- session. SET LOCAL ends with this migration's transaction.
-- Never edit this file once applied; add a new V<n>__*.sql migration instead.

SET LOCAL lock_timeout = '5s';

ALTER TABLE tasks
    ADD COLUMN parent_task_id BIGINT;

ALTER TABLE tasks
    ADD CONSTRAINT fk_tasks_parent FOREIGN KEY (parent_task_id) REFERENCES tasks (id),
    ADD CONSTRAINT ck_tasks_parent_not_self CHECK (parent_task_id IS NULL OR parent_task_id <> id);

CREATE INDEX idx_tasks_parent ON tasks (parent_task_id)
    WHERE parent_task_id IS NOT NULL;

ALTER TABLE assignment_history DROP CONSTRAINT ck_assignment_history_event_type;

ALTER TABLE assignment_history
    ADD CONSTRAINT ck_assignment_history_event_type CHECK (event_type IN
        ('CREATED', 'ACCEPTED', 'DECLINED', 'REVOKED', 'MEMBERSHIP_ENDED', 'TASK_CANCELLED', 'LEGACY_INELIGIBLE',
         'TASK_COMPLETED', 'TASK_REOPENED', 'SESSION_COMPLETED', 'TASK_BECAME_PARENT'));
