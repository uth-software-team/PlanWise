package group16.webapp.modules.schedule.service;

import static group16.webapp.support.PgLockCoordinator.outcome;
import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.availability.service.CalendarService;
import group16.webapp.modules.group.service.GroupService;
import group16.webapp.modules.schedule.api.ScheduleApi;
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
import org.springframework.transaction.PlatformTransactionManager;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/**
 * Early completion of a CONFIRMED session on PostgreSQL 16 (real modules, committed rows): before its start, while
 * it is in progress and after it ended. Checks that {@code completed_at} is the time of the action, the planned
 * times are kept, the full planned duration is credited once to the original assignment, the part after the
 * completion stops occupying time (Generate, Confirm, BUSY/FREE) while the session stays visible, the task status
 * does not change, and the guards (version, owner, provenance, duplicate, revoke/removal races) still hold.
 */
class EarlySessionCompletionPgTests extends PostgresContainerTest {

    @Autowired private ScheduleService scheduleService;
    @Autowired private ScheduleApi scheduleApi;
    @Autowired private CalendarService calendarService;
    @Autowired private AssignmentService assignmentService;
    @Autowired private GroupService groupService;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed();
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    private static final Duration HOUR = Duration.ofHours(1);

    private long session(Instant start, Instant end) {
        return f.session(f.proposal(f.member, "CONFIRMED"), f.taskId, f.member, f.assignmentId, start, end,
                "CONFIRMED");
    }

    private int version(long sessionId) {
        return jdbc.queryForObject("SELECT version FROM schedule_sessions WHERE id = ?", Integer.class, sessionId);
    }

    private Instant completedAt(long sessionId) {
        return jdbc.queryForObject("SELECT completed_at FROM schedule_sessions WHERE id = ?", Timestamp.class,
                sessionId).toInstant();
    }

    private List<TimeRange> busy(Instant from, Instant to) {
        return calendarService.busyIntervals(f.member, from, to);
    }

    // ---------------------------------------------------------------- before start, in progress, after end

    private void completeAndVerify(Instant start, Instant end) {
        long id = session(start, end);
        int creditedBefore = scheduleApi.completedMinutes(f.assignmentId);
        Instant before = Instant.now().minusMillis(5);

        var result = scheduleService.completeSession(f.member, id, version(id));

        Instant after = Instant.now().plusMillis(5);
        assertThat(result.status().name()).isEqualTo("COMPLETED");
        assertThat(f.sessionStatus(id)).isEqualTo("COMPLETED");
        // completedAt is the time of the action, whatever the planned times are.
        assertThat(completedAt(id)).isBetween(before, after);
        // The planned times are kept for history.
        assertThat(jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE id = ?", Timestamp.class, id)
                .toInstant()).isEqualTo(start.truncatedTo(java.time.temporal.ChronoUnit.MICROS));
        assertThat(jdbc.queryForObject("SELECT end_at FROM schedule_sessions WHERE id = ?", Timestamp.class, id)
                .toInstant()).isEqualTo(end.truncatedTo(java.time.temporal.ChronoUnit.MICROS));
        // The full planned duration is credited once to the original assignment.
        assertThat(scheduleApi.completedMinutes(f.assignmentId)).isEqualTo(creditedBefore + 60);
        assertThat(jdbc.queryForObject("SELECT session_minutes FROM assignment_history WHERE assignment_id = ? "
                + "AND session_id = ?", Integer.class, f.assignmentId, id)).isEqualTo(60);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM assignment_history WHERE session_id = ?",
                Integer.class, id)).isEqualTo(1);
        // Reload: the Calendar still lists it, COMPLETED, with its planned times and the new version.
        var shown = calendarService.getCalendar(f.member, Instant.now().minus(Duration.ofDays(2)),
                Instant.now().plus(Duration.ofDays(5))).sessions().stream().filter(s -> s.sessionId() == id)
                .findFirst().orElseThrow();
        assertThat(shown.status()).isEqualTo("COMPLETED");
        assertThat(shown.startAt()).isEqualTo(start.truncatedTo(java.time.temporal.ChronoUnit.MICROS));
        assertThat(shown.endAt()).isEqualTo(end.truncatedTo(java.time.temporal.ChronoUnit.MICROS));
        assertThat(shown.version()).isEqualTo(version(id));
        // The parent task status is unchanged.
        assertThat(jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, f.taskId))
                .isEqualTo("TODO");
        // A duplicate submission with the old version adds nothing.
        assertThat(outcome(() -> scheduleService.completeSession(f.member, id, version(id) - 1)))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(scheduleApi.completedMinutes(f.assignmentId)).isEqualTo(creditedBefore + 60);
    }

    @Test
    void completingBeforeTheStartIsRecordedOnce() {
        completeAndVerify(Fixture.tomorrowAt(10), Fixture.tomorrowAt(11));
    }

    @Test
    void completingWhileInProgressIsRecordedOnce() {
        Instant now = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        completeAndVerify(now.minus(Duration.ofMinutes(30)), now.plus(Duration.ofMinutes(30)));
    }

    @Test
    void completingAfterTheEndIsRecordedOnce() {
        Instant now = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        completeAndVerify(now.minus(Duration.ofHours(3)), now.minus(Duration.ofHours(2)));
    }

    // ---------------------------------------------------------------------------- the freed interval

    @Test
    void completingBeforeTheStartFreesTheWholeIntervalForConfirmBusyAndGenerate() {
        Instant start = Fixture.tomorrowAt(10);
        Instant end = Fixture.tomorrowAt(11);
        long done = session(start, end);
        // A second task of the same owner, with a draft inside the planned interval of the first session.
        long task2 = f.groupTask("Second", 60);
        long assignment2 = f.assignment(task2, f.member, "ACCEPTED", 60);
        long proposal = f.proposal(f.member, "PROPOSED");
        long draft = f.session(proposal, task2, f.member, assignment2, start.plus(Duration.ofMinutes(15)),
                start.plus(Duration.ofMinutes(45)), "PROPOSED");

        assertThat(busy(start.minus(HOUR), end.plus(HOUR))).hasSize(1);
        assertThat(outcome(() -> scheduleService.confirmProposal(f.member, proposal, new ConfirmRequest(0))))
                .as("while the first session is CONFIRMED the interval is taken")
                .isEqualTo(ErrorCode.CONSTRAINT_VIOLATION.name());

        scheduleService.completeSession(f.member, done, version(done));

        assertThat(busy(start.minus(HOUR), end.plus(HOUR))).as("completed before its start: nothing is occupied")
                .isEmpty();
        assertThat(outcome(() -> scheduleService.confirmProposal(f.member, proposal, new ConfirmRequest(0))))
                .isEqualTo("OK");
        assertThat(f.sessionStatus(draft)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(done)).as("the completed session stays in history").isEqualTo("COMPLETED");
    }

    @Test
    void theFreedIntervalIsUsedByGenerateButTheCreditedMinutesAreNotScheduledAgain() {
        Instant start = Fixture.tomorrowAt(10);
        Instant end = Fixture.tomorrowAt(11);
        // Task 1: budget 60, one 60-minute CONFIRMED session. Task 2: budget 60, nothing scheduled.
        long task1 = f.groupTask("First", 60);
        long assignment1 = f.assignment(task1, f.member, "ACCEPTED", 60);
        long done = f.session(f.proposal(f.member, "CONFIRMED"), task1, f.member, assignment1, start, end, "CONFIRMED");
        long task2 = f.groupTask("Second", 60);
        long assignment2 = f.assignment(task2, f.member, "ACCEPTED", 60);
        jdbc.update("UPDATE tasks SET deadline = CURRENT_TIMESTAMP + INTERVAL '7 days' WHERE id IN (?, ?)", task1, task2);
        GenerateScheduleRequest onlyTask2 = new GenerateScheduleRequest(start, end, List.of(task2));
        GenerateScheduleRequest onlyTask1 = new GenerateScheduleRequest(start, end, List.of(task1));

        ProposalBatchResponse blocked = scheduleService.generateProposal(f.member, onlyTask2);
        assertThat(blocked.sessions()).as("the interval is taken by the CONFIRMED session").isEmpty();

        scheduleService.completeSession(f.member, done, version(done));

        ProposalBatchResponse freed = scheduleService.generateProposal(f.member, onlyTask2);
        assertThat(freed.sessions()).as("the freed interval is scheduled").hasSize(1);
        assertThat(freed.sessions().get(0).startAt()).isEqualTo(start);
        assertThat(jdbc.queryForObject("SELECT assignment_id FROM schedule_sessions WHERE id = ?", Long.class,
                freed.sessions().get(0).sessionId())).isEqualTo(assignment2);

        // The credited 60 minutes of task 1 are not scheduled again, although the interval is free.
        ProposalBatchResponse again = scheduleService.generateProposal(f.member, onlyTask1);
        assertThat(again.sessions()).isEmpty();
    }

    @Test
    void completingWhileInProgressFreesOnlyTheRestOfTheInterval() {
        Instant now = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        Instant start = now.minus(Duration.ofMinutes(30));
        Instant end = now.plus(Duration.ofMinutes(30));
        long inProgress = session(start, end);

        scheduleService.completeSession(f.member, inProgress, version(inProgress));

        Instant completed = completedAt(inProgress);
        List<TimeRange> busy = busy(start.minus(HOUR), end.plus(HOUR));
        assertThat(busy).hasSize(1);
        assertThat(busy.get(0).start()).isEqualTo(start.truncatedTo(java.time.temporal.ChronoUnit.MICROS));
        assertThat(busy.get(0).end()).as("busy until the completion time, not the planned end").isEqualTo(completed);
        assertThat(busy.get(0).end()).isBefore(end);

        // A draft that starts after the completion and inside the planned interval is no longer in conflict.
        Instant draftStart = completed.plus(Duration.ofMinutes(2));
        Instant draftEnd = draftStart.plus(Duration.ofMinutes(15));
        java.time.ZoneId zone = Fixture.ZONE;
        assumeTrue(LocalDate.ofInstant(draftStart, zone).equals(LocalDate.ofInstant(draftEnd, zone))
                && LocalDate.ofInstant(draftEnd, zone).equals(LocalDate.ofInstant(Instant.now(), zone)));
        long task2 = f.groupTask("Second", 60);
        long assignment2 = f.assignment(task2, f.member, "ACCEPTED", 60);
        long proposal = f.proposal(f.member, "PROPOSED");
        f.session(proposal, task2, f.member, assignment2, draftStart, draftEnd, "PROPOSED");
        assertThat(outcome(() -> scheduleService.confirmProposal(f.member, proposal, new ConfirmRequest(0))))
                .isEqualTo("OK");
    }

    @Test
    void completingAfterTheEndKeepsThePlannedIntervalBusy() {
        Instant now = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        Instant start = now.minus(Duration.ofHours(3));
        Instant end = now.minus(Duration.ofHours(2));
        long past = session(start, end);

        scheduleService.completeSession(f.member, past, version(past));

        List<TimeRange> busy = busy(start.minus(HOUR), now);
        assertThat(busy).hasSize(1);
        assertThat(busy.get(0).end()).isEqualTo(end.truncatedTo(java.time.temporal.ChronoUnit.MICROS));
    }

    @Test
    void creditedMinutesAreNotFreedByTheFreedInterval() {
        // Budget 60 of the seeded task would be fully charged by one 60-minute completed session: a further draft of
        // that assignment exceeds the budget although the interval is free.
        Instant start = Fixture.tomorrowAt(10);
        long task1 = f.groupTask("Budget", 60);
        long assignment1 = f.assignment(task1, f.member, "ACCEPTED", 60);
        long done = f.session(f.proposal(f.member, "CONFIRMED"), task1, f.member, assignment1, start,
                start.plus(HOUR), "CONFIRMED");
        scheduleService.completeSession(f.member, done, version(done));
        long proposal = f.proposal(f.member, "PROPOSED");
        f.session(proposal, task1, f.member, assignment1, start, start.plus(Duration.ofMinutes(30)), "PROPOSED");

        assertThat(outcome(() -> scheduleService.confirmProposal(f.member, proposal, new ConfirmRequest(0))))
                .isEqualTo(ErrorCode.CONSTRAINT_VIOLATION.name());
    }

    // ----------------------------------------------------------------------------------------- guards

    @Test
    void staleVersionWrongOwnerAndLegacyProvenanceAreStillRejected() {
        long id = session(Fixture.tomorrowAt(10), Fixture.tomorrowAt(11));
        assertThat(outcome(() -> scheduleService.completeSession(f.member, id, version(id) + 1)))
                .isEqualTo(ErrorCode.STALE_VERSION.name());
        assertThat(outcome(() -> scheduleService.completeSession(f.other, id, version(id))))
                .isEqualTo(ErrorCode.RESOURCE_NOT_FOUND.name());
        assertThat(f.sessionStatus(id)).isEqualTo("CONFIRMED");

        long legacy = session(Fixture.tomorrowAt(14), Fixture.tomorrowAt(15));
        jdbc.update("UPDATE schedule_sessions SET assignment_id = NULL WHERE id = ?", legacy);
        assertThat(outcome(() -> scheduleService.completeSession(f.member, legacy, version(legacy))))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(f.sessionStatus(legacy)).isEqualTo("CONFIRMED");
        assertThat(scheduleApi.completedMinutes(f.assignmentId)).isZero();
    }

    @Test
    void aCancelledOrAlreadyCompletedSessionCannotBeCompletedEarly() {
        long id = session(Fixture.tomorrowAt(10), Fixture.tomorrowAt(11));
        scheduleService.completeSession(f.member, id, version(id));
        assertThat(outcome(() -> scheduleService.completeSession(f.member, id, version(id))))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());

        long cancelled = session(Fixture.tomorrowAt(12), Fixture.tomorrowAt(13));
        jdbc.update("UPDATE schedule_sessions SET status = 'CANCELLED', cancel_reason = 'TEST' WHERE id = ?", cancelled);
        assertThat(outcome(() -> scheduleService.completeSession(f.member, cancelled, 0)))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(scheduleApi.completedMinutes(f.assignmentId)).isEqualTo(60);
    }

    // ---------------------------------------------------------------- races with revoke and removal

    @Test
    void revokeCommitsFirst_theWaitingEarlyCompletionFindsTheSessionCancelled() throws Exception {
        long id = session(Fixture.tomorrowAt(10), Fixture.tomorrowAt(11));

        List<String> results = race(transactionManager, jdbc,
                () -> assignmentService.revoke(f.leader, f.assignmentId, "Leader decision"),
                () -> scheduleService.completeSession(f.member, id, 0));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(f.sessionStatus(id)).isEqualTo("CANCELLED");
        assertThat(scheduleApi.completedMinutes(f.assignmentId)).isZero();
    }

    @Test
    void completionCommitsFirst_revokeKeepsTheCompletedSessionAndItsCredit() throws Exception {
        long id = session(Fixture.tomorrowAt(10), Fixture.tomorrowAt(11));

        List<String> results = race(transactionManager, jdbc,
                () -> scheduleService.completeSession(f.member, id, 0),
                () -> assignmentService.revoke(f.leader, f.assignmentId, "Leader decision"));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(id)).isEqualTo("COMPLETED");
        assertThat(scheduleApi.completedMinutes(f.assignmentId)).isEqualTo(60);
        assertThat(jdbc.queryForObject("SELECT completed_minutes FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'REVOKED'", Integer.class, f.assignmentId)).isEqualTo(60);
    }

    @Test
    void removalCommitsFirst_theWaitingEarlyCompletionFindsTheSessionCancelled() throws Exception {
        long id = session(Fixture.tomorrowAt(10), Fixture.tomorrowAt(11));

        List<String> results = race(transactionManager, jdbc,
                () -> groupService.removeMember(f.leader, f.groupId, f.member, null),
                () -> scheduleService.completeSession(f.member, id, 0));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(f.sessionStatus(id)).isEqualTo("CANCELLED");
    }

    @Test
    void completionCommitsFirst_removalKeepsTheCompletedSession() throws Exception {
        long id = session(Fixture.tomorrowAt(10), Fixture.tomorrowAt(11));

        List<String> results = race(transactionManager, jdbc,
                () -> scheduleService.completeSession(f.member, id, 0),
                () -> groupService.removeMember(f.leader, f.groupId, f.member, null));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(id)).isEqualTo("COMPLETED");
        assertThat(scheduleApi.completedMinutes(f.assignmentId)).isEqualTo(60);
    }
}
