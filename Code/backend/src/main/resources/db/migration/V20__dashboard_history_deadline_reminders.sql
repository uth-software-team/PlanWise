-- V20: WP-6a/WP-6b group dashboard, assignment history reads and deadline reminders. Additive only.
--  * tasks.deadline_revision: counts the real changes of tasks.deadline (remove, re-add and A -> B -> A each advance
--    it), independent of tasks.version. A deadline reminder is keyed by it, so a new deadline gets a new cycle.
--    Rows that already have a deadline start at revision 1, rows without one at 0.
--  * idx_tasks_open_deadline: serves the reminder candidate scan (open, undeleted tasks that have a deadline).
--  * reminder_job_state: one row per background job; enabled_at is the instant the deadline reminder job first ran.
--    Overdue deadlines before it are never reminded (no backlog burst on the first enablement).
--  * assignment_history.task_title / group_name: snapshot of the names when the event was written. Rows written
--    before V20 (LIVE or BACKFILL) keep NULL; the read API reports them as "no snapshot", never guesses a name.
--  * Two indexes for the stable keyset-free page order of the history reads (occurred_at DESC, id DESC).
-- Never edit this file once applied; add a new V<n>__*.sql migration instead.

ALTER TABLE tasks
    ADD COLUMN deadline_revision INT NOT NULL DEFAULT 0;

UPDATE tasks SET deadline_revision = 1 WHERE deadline IS NOT NULL;

ALTER TABLE tasks
    ADD CONSTRAINT ck_tasks_deadline_revision CHECK (deadline_revision >= 0);

CREATE INDEX idx_tasks_open_deadline ON tasks (deadline, id)
    WHERE deleted_at IS NULL AND deadline IS NOT NULL AND status IN ('TODO', 'IN_PROGRESS');

CREATE TABLE reminder_job_state (
    job_name   VARCHAR(64)              NOT NULL,
    enabled_at TIMESTAMP WITH TIME ZONE NOT NULL,

    CONSTRAINT pk_reminder_job_state PRIMARY KEY (job_name)
);

ALTER TABLE assignment_history
    ADD COLUMN task_title VARCHAR(255),
    ADD COLUMN group_name VARCHAR(100);

CREATE INDEX idx_assignment_history_assignee_time ON assignment_history (assignee_user_id, occurred_at DESC, id DESC);
CREATE INDEX idx_assignment_history_group_time ON assignment_history (group_id, occurred_at DESC, id DESC);
