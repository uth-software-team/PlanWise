-- V22: E1 manual scheduling, personal event metadata and custom recurrence, E2 selected confirm. Additive except
-- three relaxations that existing rows satisfy (nullable proposal_id, wider recurrence_type CHECK).
--  * schedule_sessions.proposal_id becomes nullable: a MANUAL session is placed by the owner straight into the
--    calendar and never belonged to a draft. The composite FK (proposal_id, user_id) is MATCH SIMPLE, so a NULL
--    proposal_id skips it; the owner is still bound by fk_schedule_sessions_user. ENGINE sessions keep a proposal.
--  * schedule_sessions.source: ENGINE (generated, confirmed from a draft) or MANUAL (placed by hand).
--  * schedule_sessions.manual_intent: durable "the user chose this time". TRUE for every MANUAL session and for an
--    ENGINE session the user moved or resized after confirming. Replacement decisions never treat such a session as
--    generic engine output; it is only replaced when named explicitly with its version.
--  * fixed_events: metadata (time_zone, location, url) and the CUSTOM recurrence (every N days / weeks / months,
--    several weekdays, day-of-month or nth weekday, end never / on a date / after N occurrences). start_at/end_at of a
--    CUSTOM row are its first occurrence; the series keeps the local wall-clock time of that occurrence in time_zone.
--    ONCE and WEEKLY rows are unchanged (time_zone NULL = the owner's current zone, as before).
--  * fixed_event_exceptions: one row per changed occurrence, identified by original_start_at (the instant the series
--    rule generated, so it is stable while the rule is unchanged). CANCELLED removes the occurrence; OVERRIDE moves it
--    and may replace title / note / location / url (NULL = inherit). Deleting one occurrence never adds a make-up one.
--  * schedule_sessions.cancel_reason already allows 32 characters: NOT_SELECTED and REPLACED are new codes.
-- Never edit this file once applied; add a new V<n>__*.sql migration instead.

-- ---------------------------------------------------------------------------------------------------------------
-- schedule_sessions
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE schedule_sessions
    ALTER COLUMN proposal_id DROP NOT NULL;

ALTER TABLE schedule_sessions
    ADD COLUMN source        VARCHAR(8) NOT NULL DEFAULT 'ENGINE',
    ADD COLUMN manual_intent BOOLEAN    NOT NULL DEFAULT FALSE;

ALTER TABLE schedule_sessions
    ADD CONSTRAINT ck_schedule_sessions_source CHECK (source IN ('ENGINE', 'MANUAL')),
    -- Written as implications so an unknown source only violates ck_schedule_sessions_source.
    ADD CONSTRAINT ck_schedule_sessions_manual_origin CHECK (
        (source <> 'MANUAL' OR (proposal_id IS NULL AND manual_intent))
        AND (source <> 'ENGINE' OR proposal_id IS NOT NULL)),
    ADD CONSTRAINT ck_schedule_sessions_no_orphan_draft CHECK (proposal_id IS NOT NULL OR status <> 'PROPOSED');

-- ---------------------------------------------------------------------------------------------------------------
-- fixed_events
-- ---------------------------------------------------------------------------------------------------------------
ALTER TABLE fixed_events
    ADD COLUMN time_zone       VARCHAR(64),
    ADD COLUMN location        VARCHAR(255),
    ADD COLUMN url             VARCHAR(2048),
    ADD COLUMN rec_unit        VARCHAR(8),
    ADD COLUMN rec_interval    INT,
    ADD COLUMN rec_weekdays    VARCHAR(20),
    ADD COLUMN rec_month_mode  VARCHAR(16),
    ADD COLUMN rec_month_day   SMALLINT,
    ADD COLUMN rec_nth         SMALLINT,
    ADD COLUMN rec_nth_weekday SMALLINT,
    ADD COLUMN rec_end_mode    VARCHAR(8),
    ADD COLUMN rec_count       INT;

ALTER TABLE fixed_events DROP CONSTRAINT ck_fixed_events_recurrence_type;
ALTER TABLE fixed_events
    ADD CONSTRAINT ck_fixed_events_recurrence_type CHECK (recurrence_type IN ('ONCE', 'WEEKLY', 'CUSTOM')),
    ADD CONSTRAINT ck_fixed_events_url CHECK (url IS NULL OR url ~* '^https?://[^[:space:]]+$'),
    ADD CONSTRAINT ck_fixed_events_custom CHECK (
        recurrence_type <> 'CUSTOM'
        OR (start_at IS NOT NULL AND end_at IS NOT NULL AND time_zone IS NOT NULL
            AND rec_unit IN ('DAY', 'WEEK', 'MONTH')
            AND rec_interval BETWEEN 1 AND 366
            AND rec_end_mode IN ('NEVER', 'UNTIL', 'COUNT')
            AND (rec_end_mode <> 'UNTIL' OR effective_until IS NOT NULL)
            AND (rec_end_mode <> 'COUNT' OR rec_count BETWEEN 1 AND 730)
            AND (rec_unit <> 'WEEK' OR rec_weekdays IS NOT NULL)
            AND (rec_unit <> 'MONTH' OR rec_month_mode IN ('DAY_OF_MONTH', 'NTH_WEEKDAY')))),
    ADD CONSTRAINT ck_fixed_events_rec_parts CHECK (
        (rec_month_day IS NULL OR rec_month_day BETWEEN 1 AND 31)
        AND (rec_nth IS NULL OR rec_nth BETWEEN -1 AND 5)
        AND (rec_nth_weekday IS NULL OR rec_nth_weekday BETWEEN 1 AND 7));

-- ---------------------------------------------------------------------------------------------------------------
-- fixed_event_exceptions
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE fixed_event_exceptions (
    id                BIGINT GENERATED BY DEFAULT AS IDENTITY,
    fixed_event_id    BIGINT                   NOT NULL,
    original_start_at TIMESTAMP WITH TIME ZONE NOT NULL,
    kind              VARCHAR(10)              NOT NULL,
    start_at          TIMESTAMP WITH TIME ZONE,
    end_at            TIMESTAMP WITH TIME ZONE,
    title             VARCHAR(255),
    note              TEXT,
    location          VARCHAR(255),
    url               VARCHAR(2048),
    created_at        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT pk_fixed_event_exceptions PRIMARY KEY (id),
    CONSTRAINT fk_fixed_event_exceptions_event FOREIGN KEY (fixed_event_id) REFERENCES fixed_events (id) ON DELETE CASCADE,
    CONSTRAINT uk_fixed_event_exceptions_occurrence UNIQUE (fixed_event_id, original_start_at),
    CONSTRAINT ck_fixed_event_exceptions_kind CHECK (kind IN ('CANCELLED', 'OVERRIDE')),
    CONSTRAINT ck_fixed_event_exceptions_override CHECK (
        kind <> 'OVERRIDE' OR (start_at IS NOT NULL AND end_at IS NOT NULL AND start_at < end_at)),
    CONSTRAINT ck_fixed_event_exceptions_url CHECK (url IS NULL OR url ~* '^https?://[^[:space:]]+$')
);
