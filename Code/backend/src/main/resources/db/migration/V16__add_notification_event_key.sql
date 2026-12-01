-- V16: idempotent delivery for notifications (WP-1). event_key identifies one business event for one
-- recipient, e.g. 'TASK_ASSIGNED:TASK_ASSIGNMENT:42'. NULL for legacy rows and callers without a stable
-- reference; NULLs never collide, so existing rows are kept unchanged.
-- Never edit this file once applied; add a new V<n>__*.sql migration instead.

ALTER TABLE notifications ADD COLUMN event_key VARCHAR(120);

ALTER TABLE notifications
    ADD CONSTRAINT uq_notifications_user_event_key UNIQUE (user_id, event_key);
