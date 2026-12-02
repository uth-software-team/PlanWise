package group16.webapp.modules.schedule.service;

import static group16.webapp.support.PgLockCoordinator.outcome;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.availability.dto.CalendarResponse;
import group16.webapp.modules.availability.dto.CalendarResponse.CalendarSession;
import group16.webapp.modules.availability.service.CalendarService;
import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.schedule.dto.GenerateScheduleRequest;
import group16.webapp.modules.schedule.dto.ProposalBatchResponse;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;

/**
 * The manual completion flow end to end on PostgreSQL 16 (real modules): generate, confirm, read the Calendar, and
 * complete a session with the {@code version} the Calendar returned. Also: a stale version, a caller who does not own
 * the session, a session completed before its start, and a legacy group session whose assignment cannot be verified.
 */
class CalendarSessionCompletionPgTests extends PostgresContainerTest {

    @Autowired private ScheduleService scheduleService;
    @Autowired private CalendarService calendarService;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed();
        jdbc.update("UPDATE tasks SET deadline = CURRENT_TIMESTAMP + INTERVAL '7 days' WHERE id = ?", f.taskId);
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    private CalendarResponse calendarOf(long userId) {
        Instant now = Instant.now();
        return calendarService.getCalendar(userId, now.minus(Duration.ofDays(2)), now.plus(Duration.ofDays(5)));
    }

    private CalendarSession calendarSession(long userId, long sessionId) {
        return calendarOf(userId).sessions().stream().filter(s -> s.sessionId() == sessionId).findFirst()
                .orElseThrow(() -> new AssertionError("session " + sessionId + " is not in the calendar"));
    }

    /** Generates and confirms one session; returns its id. */
    private long confirmedSession() {
        Instant windowStart = Fixture.tomorrowAt(0);
        ProposalBatchResponse generated = scheduleService.generateProposal(f.member,
                new GenerateScheduleRequest(windowStart, windowStart.plus(Duration.ofDays(2)), null));
        assertThat(generated.sessions()).hasSize(1);
        scheduleService.confirmProposal(f.member, generated.proposalId(), new ConfirmRequest(generated.version()));
        return generated.sessions().get(0).sessionId();
    }

    @Test
    void generateConfirmCalendarThenCompleteWithTheReturnedVersion() {
        long sessionId = confirmedSession();

        CalendarSession shown = calendarSession(f.member, sessionId);
        Integer stored = jdbc.queryForObject("SELECT version FROM schedule_sessions WHERE id = ?", Integer.class,
                sessionId);
        assertThat(shown.version()).as("the Calendar shows the persisted version").isEqualTo(stored);
        assertThat(shown.status()).isEqualTo("CONFIRMED");

        // Stale version.
        assertThat(outcome(() -> scheduleService.completeSession(f.member, sessionId, shown.version() + 1)))
                .isEqualTo(ErrorCode.STALE_VERSION.name());
        // Another user is not the owner: 404, and the session is not in their Calendar either.
        assertThat(outcome(() -> scheduleService.completeSession(f.other, sessionId, shown.version())))
                .isEqualTo(ErrorCode.RESOURCE_NOT_FOUND.name());
        assertThat(calendarOf(f.other).sessions()).isEmpty();
        assertThat(f.sessionStatus(sessionId)).isEqualTo("CONFIRMED");

        // The version the Calendar returned completes the session even though it has not started (early completion).
        Instant plannedStart = shown.startAt();
        Instant plannedEnd = shown.endAt();
        var completed = scheduleService.completeSession(f.member, sessionId, shown.version());
        assertThat(completed.status().name()).isEqualTo("COMPLETED");
        CalendarSession after = calendarSession(f.member, sessionId);
        assertThat(after.status()).isEqualTo("COMPLETED");
        assertThat(after.version()).isEqualTo(shown.version() + 1);
        assertThat(after.startAt()).as("planned times are kept").isEqualTo(plannedStart);
        assertThat(after.endAt()).isEqualTo(plannedEnd);
        assertThat(f.historyCount(f.assignmentId, "SESSION_COMPLETED")).isEqualTo(1);
        // A repeat of the completion is rejected (the session is no longer CONFIRMED) and adds nothing.
        assertThat(outcome(() -> scheduleService.completeSession(f.member, sessionId, shown.version())))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(f.historyCount(f.assignmentId, "SESSION_COMPLETED")).isEqualTo(1);
    }

    @Test
    void aLegacyGroupSessionIsShownWithItsVersionButCannotBeCompleted() {
        Instant start = Instant.now().minus(Duration.ofHours(3));
        long legacy = f.session(f.proposal(f.member, "CONFIRMED"), f.taskId, f.member, null, start,
                start.plus(Duration.ofHours(1)), "CONFIRMED");

        CalendarSession shown = calendarSession(f.member, legacy);

        assertThat(shown.version()).isZero();
        assertThat(outcome(() -> scheduleService.completeSession(f.member, legacy, shown.version())))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(f.sessionStatus(legacy)).isEqualTo("CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT assignment_id FROM schedule_sessions WHERE id = ?", Long.class, legacy))
                .as("provenance is never filled in").isNull();
    }
}
