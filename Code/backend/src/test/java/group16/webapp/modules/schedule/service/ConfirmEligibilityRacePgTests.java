package group16.webapp.modules.schedule.service;

import static group16.webapp.support.PgLockCoordinator.outcome;
import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.group.service.GroupService;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.schedule.dto.GenerateScheduleRequest;
import group16.webapp.modules.schedule.dto.ProposalBatchResponse;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

/**
 * WP-3 gate on PostgreSQL 16 (real Assignment, Group, Task, Schedule and Availability modules, committed rows):
 * Confirm against every eligibility mutation in both commit orders, plus Generate with and without a draft,
 * Complete Session against membership removal, rollback, unrelated scopes, completed-session retention, boundary
 * instants and null legacy provenance. Coordination is deterministic: the first operation keeps its transaction (and
 * locks) open until {@code pg_stat_activity} shows the second one waiting on a lock.
 *
 * <ul>
 *   <li>Mutation commits first: the waiting Confirm cannot commit (409; nothing is CONFIRMED).</li>
 *   <li>Confirm commits first: the waiting mutation then invalidates the just-confirmed sessions.</li>
 * </ul>
 */
class ConfirmEligibilityRacePgTests extends PostgresContainerTest {

    private static final String REASON = "Leader decision for the test";

    @Autowired private ScheduleService scheduleService;
    @Autowired private ScheduleApi scheduleApi;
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

    // ------------------------------------------------------------------------------------------ helpers

    /** A PROPOSED batch with one session of the assignment tomorrow 10:00-11:00. Returns {proposal, session}. */
    private long[] draft() {
        long proposal = f.proposal(f.member, "PROPOSED");
        long session = f.session(proposal, f.taskId, f.member, f.assignmentId,
                Fixture.tomorrowAt(10), Fixture.tomorrowAt(11), "PROPOSED");
        return new long[] {proposal, session};
    }

    /** A CONFIRMED batch holding one session in {@code status}. Returns the session id. */
    private long confirmedSession(Instant start, Instant end, String status) {
        long proposal = f.proposal(f.member, "CONFIRMED");
        return f.session(proposal, f.taskId, f.member, f.assignmentId, start, end, status);
    }

    private Runnable confirm(long proposalId) {
        return () -> scheduleService.confirmProposal(f.member, proposalId, new ConfirmRequest(0));
    }

    private int confirmedSessionCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM schedule_sessions WHERE user_id = ? AND status = 'CONFIRMED'",
                Integer.class, f.member);
    }

    // ------------------------------------------------------- Confirm versus eligibility loss: mutation first

    @Test
    void revokeCommitsFirst_staleConfirmCannotCommit() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc,
                () -> assignmentService.revoke(f.leader, f.assignmentId, REASON), confirm(d[0]));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(confirmedSessionCount()).isZero();
        assertThat(f.proposalStatus(d[0])).isEqualTo("CANCELLED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(d[1])).isEqualTo("LEADER_REVOKED");
        assertThat(f.assignmentStatus(f.assignmentId)).isEqualTo("REVOKED");
    }

    @Test
    void removalCommitsFirst_staleConfirmCannotCommit() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc,
                () -> groupService.removeMember(f.leader, f.groupId, f.member, null), confirm(d[0]));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(confirmedSessionCount()).isZero();
        assertThat(f.proposalStatus(d[0])).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT ended_reason_code FROM task_assignments WHERE id = ?", String.class,
                f.assignmentId)).isEqualTo("MEMBERSHIP_ENDED");
    }

    @Test
    void completionCommitsFirst_staleConfirmCannotCommit() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc,
                () -> assignmentService.changeTaskStatus(f.member, f.assignmentId,
                        new AssignmentTaskStatusRequest(TaskStatus.COMPLETED, 0)),
                confirm(d[0]));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(confirmedSessionCount()).isZero();
        assertThat(f.sessionCancelReason(d[1])).isEqualTo("TASK_COMPLETED");
    }

    /**
     * The writer changes eligibility without touching the draft (a raw transaction holding the assignment row), so
     * only Confirm's own recheck under the lock can stop it: it must fail HC-08, not commit.
     */
    @Test
    void foreignWriterCommitsFirst_confirmRechecksEligibilityUnderTheLock() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc,
                () -> jdbc.update("UPDATE task_assignments SET status = 'REVOKED', ended_at = CURRENT_TIMESTAMP, "
                        + "ended_reason_code = 'LEADER_REVOKED' WHERE id = ?", f.assignmentId),
                confirm(d[0]));

        assertThat(results).containsExactly("OK", ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(confirmedSessionCount()).isZero();
        assertThat(f.proposalStatus(d[0])).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("PROPOSED");
    }

    // -------------------------------------------------------- Confirm versus eligibility loss: Confirm first

    @Test
    void confirmCommitsFirst_revokeInvalidatesTheConfirmedSessions() throws Exception {
        long[] d = draft();
        Timestamp originalStart = jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE id = ?",
                Timestamp.class, d[1]);

        List<String> results = race(transactionManager, jdbc, confirm(d[0]),
                () -> assignmentService.revoke(f.leader, f.assignmentId, REASON));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.proposalStatus(d[0])).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(d[1])).isEqualTo("LEADER_REVOKED");
        assertThat(jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE id = ?", Timestamp.class, d[1]))
                .as("original times are preserved").isEqualTo(originalStart);
        assertThat(jdbc.queryForObject("SELECT sessions_cancelled FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'REVOKED'", Integer.class, f.assignmentId)).isEqualTo(1);
    }

    @Test
    void confirmCommitsFirst_removalInvalidatesTheConfirmedSessions() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc, confirm(d[0]),
                () -> groupService.removeMember(f.leader, f.groupId, f.member, null));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(d[1])).isEqualTo("MEMBERSHIP_ENDED");
        assertThat(jdbc.queryForObject("SELECT status FROM group_members WHERE group_id = ? AND user_id = ?",
                String.class, f.groupId, f.member)).isEqualTo("INACTIVE");
    }

    @Test
    void confirmCommitsFirst_completionInvalidatesTheConfirmedSessions() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc, confirm(d[0]),
                () -> assignmentService.changeTaskStatus(f.member, f.assignmentId,
                        new AssignmentTaskStatusRequest(TaskStatus.COMPLETED, 0)));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(d[1])).isEqualTo("TASK_COMPLETED");
        assertThat(jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, f.taskId))
                .isEqualTo("COMPLETED");
    }

    @Test
    void confirmCommitsFirst_taskCancelInvalidatesTheConfirmedSessions() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc, confirm(d[0]),
                () -> assignmentService.cancelTask(f.leader, f.taskId,
                        new group16.webapp.modules.assignment.dto.AssignmentReopenRequest(REASON, 0)));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionCancelReason(d[1])).isEqualTo("TASK_CANCELLED");
        assertThat(f.assignmentStatus(f.assignmentId)).isEqualTo("REVOKED");
    }

    // ------------------------------------------------------------------- rollback, scopes, retention

    /** A failing notification rolls the whole transition back: state, sessions, draft and history. */
    @Test
    void notificationFailureRollsTheWholeRevokeBack() {
        long[] d = draft();
        jdbc.execute("CREATE OR REPLACE FUNCTION pg_test_fail_notifications() RETURNS trigger AS $$ "
                + "BEGIN RAISE EXCEPTION 'notification write forced to fail'; END; $$ LANGUAGE plpgsql");
        jdbc.execute("CREATE TRIGGER trg_pg_test_fail_notifications BEFORE INSERT ON notifications "
                + "FOR EACH ROW EXECUTE FUNCTION pg_test_fail_notifications()");
        try {
            String result = outcome(() -> assignmentService.revoke(f.leader, f.assignmentId, REASON));
            assertThat(result).startsWith("UNEXPECTED");
        } finally {
            jdbc.execute("DROP TRIGGER trg_pg_test_fail_notifications ON notifications");
            jdbc.execute("DROP FUNCTION pg_test_fail_notifications()");
        }

        assertThat(f.assignmentStatus(f.assignmentId)).isEqualTo("ACCEPTED");
        assertThat(f.proposalStatus(d[0])).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("PROPOSED");
        assertThat(f.historyCount(f.assignmentId, "REVOKED")).isZero();
        assertThat(jdbc.queryForObject("SELECT lifecycle_seq FROM task_assignments WHERE id = ?", Integer.class,
                f.assignmentId)).isZero();
    }

    @Test
    void unrelatedScopesAreNotTouched() {
        long[] d = draft();
        // Another owner, another task, another assignment: confirmed session and draft.
        long otherTask = f.groupTask("Other", 60);
        long otherAssignment = f.assignment(otherTask, f.other, "ACCEPTED", 60);
        f.availableAllWeek(f.other);
        long otherProposal = f.proposal(f.other, "PROPOSED");
        long otherSession = f.session(otherProposal, otherTask, f.other, otherAssignment,
                Fixture.tomorrowAt(14), Fixture.tomorrowAt(15), "PROPOSED");
        long otherConfirmed = f.session(f.proposal(f.other, "CONFIRMED"), otherTask, f.other, otherAssignment,
                Fixture.tomorrowAt(16), Fixture.tomorrowAt(17), "CONFIRMED");

        assignmentService.revoke(f.leader, f.assignmentId, REASON);

        assertThat(f.sessionStatus(d[1])).isEqualTo("CANCELLED");
        assertThat(f.sessionStatus(otherSession)).isEqualTo("PROPOSED");
        assertThat(f.proposalStatus(otherProposal)).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(otherConfirmed)).isEqualTo("CONFIRMED");
        assertThat(f.assignmentStatus(otherAssignment)).isEqualTo("ACCEPTED");
    }

    /** End boundary [start, end): a session ending exactly at the instant is kept; one starting at it is cancelled. */
    @Test
    void completedAndPastConfirmedSessionsAreRetainedAtTheBoundary() {
        Instant now = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        long completed = confirmedSession(now.minus(Duration.ofHours(3)), now.minus(Duration.ofHours(2)), "COMPLETED");
        long endsAtNow = confirmedSession(now.minus(Duration.ofHours(1)), now, "CONFIRMED");
        long inProgress = confirmedSession(now.minus(Duration.ofMinutes(30)), now.plus(Duration.ofMinutes(30)),
                "CONFIRMED");
        long startsAtNow = confirmedSession(now, now.plus(Duration.ofHours(1)), "CONFIRMED");
        long future = confirmedSession(now.plus(Duration.ofDays(1)), now.plus(Duration.ofDays(1)).plusSeconds(3600),
                "CONFIRMED");

        ScheduleApi.SessionInvalidation result = new TransactionTemplate(transactionManager).execute(status ->
                scheduleApi.invalidateForEndedAssignment(f.assignmentId, f.taskId, f.member, true, now, "TEST_END"));

        assertThat(result).isNotNull();
        assertThat(result.cancelled()).isEqualTo(3);
        assertThat(f.sessionStatus(completed)).isEqualTo("COMPLETED");
        assertThat(f.sessionStatus(endsAtNow)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(inProgress)).isEqualTo("CANCELLED");
        assertThat(f.sessionStatus(startsAtNow)).isEqualTo("CANCELLED");
        assertThat(f.sessionStatus(future)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(completed)).isNull();
        assertThat(f.sessionCancelReason(inProgress)).isEqualTo("TEST_END");
    }

    // --------------------------------------------------------------------------- null legacy provenance

    @Test
    void legacySessionsAreCancelledOnlyWhenTheScopeIsVerifiable_provenanceStaysNull() {
        long legacy = confirmedSession(Fixture.tomorrowAt(10), Fixture.tomorrowAt(11), "CONFIRMED");
        jdbc.update("UPDATE schedule_sessions SET assignment_id = NULL WHERE id = ?", legacy);

        assignmentService.revoke(f.leader, f.assignmentId, REASON);

        assertThat(f.sessionStatus(legacy)).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT assignment_id FROM schedule_sessions WHERE id = ?", Long.class,
                legacy)).as("provenance is never filled in").isNull();
        assertThat(jdbc.queryForObject("SELECT legacy_sessions_cancelled FROM assignment_history "
                + "WHERE assignment_id = ? AND event_type = 'REVOKED'", Integer.class, f.assignmentId)).isEqualTo(1);
    }

    @Test
    void ambiguousLegacyScopeLeavesTheSessionIntactAndReportsIt() {
        // The owner had an earlier assignment row for the same task: which one the session belongs to is unknown.
        f.assignment(f.taskId, f.member, "REVOKED", 120);
        long legacy = confirmedSession(Fixture.tomorrowAt(10), Fixture.tomorrowAt(11), "CONFIRMED");
        jdbc.update("UPDATE schedule_sessions SET assignment_id = NULL WHERE id = ?", legacy);

        assignmentService.revoke(f.leader, f.assignmentId, REASON);

        assertThat(f.sessionStatus(legacy)).isEqualTo("CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT legacy_sessions_skipped FROM assignment_history "
                + "WHERE assignment_id = ? AND event_type = 'REVOKED'", Integer.class, f.assignmentId)).isEqualTo(1);
    }

    @Test
    void legacyGroupTaskDraftCannotBeConfirmed() {
        long proposal = f.proposal(f.member, "PROPOSED");
        long session = f.session(proposal, f.taskId, f.member, null, Fixture.tomorrowAt(10),
                Fixture.tomorrowAt(11), "PROPOSED");

        assertThat(outcome(confirm(proposal))).isEqualTo(ErrorCode.DATA_CONFLICT.name());

        assertThat(f.proposalStatus(proposal)).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(session)).isEqualTo("PROPOSED");
    }

    @Test
    void legacyGroupTaskSessionCannotBeCompletedBecauseItsAssignmentIsUnknown() {
        Instant start = Instant.now().minus(Duration.ofHours(3));
        long legacy = confirmedSession(start, start.plus(Duration.ofHours(1)), "CONFIRMED");
        jdbc.update("UPDATE schedule_sessions SET assignment_id = NULL WHERE id = ?", legacy);

        assertThat(outcome(() -> scheduleService.completeSession(f.member, legacy, 0)))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(f.sessionStatus(legacy)).isEqualTo("CONFIRMED");
    }

    // ------------------------------------------------------------------------ provenance end to end

    @Test
    void generateEditConfirmCarryTheExactAssignment() {
        jdbc.update("UPDATE tasks SET deadline = CURRENT_TIMESTAMP + INTERVAL '7 days' WHERE id = ?", f.taskId);
        Instant windowStart = Fixture.tomorrowAt(0);

        ProposalBatchResponse generated = scheduleService.generateProposal(f.member,
                new GenerateScheduleRequest(windowStart, windowStart.plus(Duration.ofDays(2)), null));
        assertThat(generated.sessions()).hasSize(1);
        long sessionId = generated.sessions().get(0).sessionId();
        assertThat(assignmentOf(sessionId)).isEqualTo(f.assignmentId);

        Instant start = Fixture.tomorrowAt(13);
        ProposalBatchResponse edited = scheduleService.editSession(f.member, sessionId,
                new group16.webapp.modules.schedule.dto.SessionEditRequest(start, start.plus(Duration.ofHours(1)),
                        generated.version()));
        assertThat(assignmentOf(sessionId)).isEqualTo(f.assignmentId);

        ProposalBatchResponse confirmed = scheduleService.confirmProposal(f.member, edited.proposalId(),
                new ConfirmRequest(edited.version()));
        assertThat(confirmed.status().name()).isEqualTo("CONFIRMED");
        assertThat(assignmentOf(sessionId)).isEqualTo(f.assignmentId);
        assertThat(f.sessionStatus(sessionId)).isEqualTo("CONFIRMED");
    }

    private Long assignmentOf(long sessionId) {
        return jdbc.queryForObject("SELECT assignment_id FROM schedule_sessions WHERE id = ?", Long.class, sessionId);
    }

    // ------------------------------------------------------------------------------------- Generate races

    /** Since PR-T05 (F1) the two Generates are serialized on the owner lock; the unique index is only a fallback. */
    @Test
    void twoGeneratesWithoutADraftSerializeOnTheActiveDraftIndex() throws Exception {
        jdbc.update("UPDATE tasks SET deadline = CURRENT_TIMESTAMP + INTERVAL '7 days' WHERE id = ?", f.taskId);
        Instant windowStart = Fixture.tomorrowAt(0);
        GenerateScheduleRequest request = new GenerateScheduleRequest(windowStart, windowStart.plus(Duration.ofDays(2)),
                null);
        AtomicReference<Long> firstProposal = new AtomicReference<>();

        List<String> results = race(transactionManager, jdbc,
                () -> firstProposal.set(scheduleService.generateProposal(f.member, request).proposalId()),
                () -> scheduleService.generateProposal(f.member, request));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_proposals WHERE user_id = ? "
                + "AND status = 'PROPOSED'", Integer.class, f.member)).isEqualTo(1);
        assertThat(f.proposalStatus(firstProposal.get())).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT cancel_reason FROM schedule_proposals WHERE id = ?", String.class,
                firstProposal.get())).isEqualTo("SUPERSEDED");
    }

    @Test
    void generateWaitsForAConfirmAndLeavesTheConfirmedBatchAlone() throws Exception {
        long[] d = draft();
        jdbc.update("UPDATE tasks SET deadline = CURRENT_TIMESTAMP + INTERVAL '7 days' WHERE id = ?", f.taskId);
        Instant windowStart = Fixture.tomorrowAt(0);

        List<String> results = race(transactionManager, jdbc, confirm(d[0]),
                () -> scheduleService.generateProposal(f.member,
                        new GenerateScheduleRequest(windowStart, windowStart.plus(Duration.ofDays(2)), null)));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.proposalStatus(d[0])).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_proposals WHERE user_id = ? "
                + "AND status = 'PROPOSED'", Integer.class, f.member)).isEqualTo(1);
    }

    @Test
    void generateWaitsForADiscardAndKeepsItsOutcome() throws Exception {
        long[] d = draft();
        jdbc.update("UPDATE tasks SET deadline = CURRENT_TIMESTAMP + INTERVAL '7 days' WHERE id = ?", f.taskId);
        Instant windowStart = Fixture.tomorrowAt(0);

        List<String> results = race(transactionManager, jdbc,
                () -> scheduleService.discardProposal(f.member, d[0], 0),
                () -> scheduleService.generateProposal(f.member,
                        new GenerateScheduleRequest(windowStart, windowStart.plus(Duration.ofDays(2)), null)));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.proposalStatus(d[0])).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT cancel_reason FROM schedule_proposals WHERE id = ?", String.class,
                d[0])).isEqualTo("USER_DISCARDED");
        assertThat(f.sessionCancelReason(d[1])).isEqualTo("USER_DISCARDED");
    }

    // ------------------------------------------------------------- Complete Session coordination

    private long pastSession() {
        Instant start = Instant.now().minus(Duration.ofHours(3));
        return confirmedSession(start, start.plus(Duration.ofHours(1)), "CONFIRMED");
    }

    @Test
    void completeSessionWaitsForARemovalAndThenStillRecordsAPastSession() throws Exception {
        long past = pastSession();

        List<String> results = race(transactionManager, jdbc,
                () -> groupService.removeMember(f.leader, f.groupId, f.member, null),
                () -> scheduleService.completeSession(f.member, past, 0));

        // The removal ended the assignment now; the session ended before that, so it was eligible when it ended.
        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(past)).isEqualTo("COMPLETED");
        assertThat(f.historyCount(f.assignmentId, "SESSION_COMPLETED")).isEqualTo(1);
        assertThat(f.historyCount(f.assignmentId, "MEMBERSHIP_ENDED")).isEqualTo(1);
    }

    @Test
    void completeSessionWaitsForARemovalWhichCancelledTheFutureSession() throws Exception {
        long future = confirmedSession(Fixture.tomorrowAt(10), Fixture.tomorrowAt(11), "CONFIRMED");

        List<String> results = race(transactionManager, jdbc,
                () -> groupService.removeMember(f.leader, f.groupId, f.member, null),
                () -> scheduleService.completeSession(f.member, future, 0));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(f.sessionStatus(future)).isEqualTo("CANCELLED");
    }

    @Test
    void removalWaitsForACompleteSessionAndKeepsTheCompletedSession() throws Exception {
        long past = pastSession();

        List<String> results = race(transactionManager, jdbc,
                () -> scheduleService.completeSession(f.member, past, 0),
                () -> groupService.removeMember(f.leader, f.groupId, f.member, null));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(past)).isEqualTo("COMPLETED");
        assertThat(f.assignmentStatus(f.assignmentId)).isEqualTo("REVOKED");
    }

    @Test
    void concurrentCompletionsOfTwoSessionsGetSeparateHistoryAndARetryAddsNone() throws Exception {
        Instant start = Instant.now().minus(Duration.ofHours(5));
        long s1 = confirmedSession(start, start.plus(Duration.ofHours(1)), "CONFIRMED");
        long s2 = confirmedSession(start.plus(Duration.ofHours(2)), start.plus(Duration.ofHours(3)), "CONFIRMED");

        List<String> results = race(transactionManager, jdbc,
                () -> scheduleService.completeSession(f.member, s1, 0),
                () -> scheduleService.completeSession(f.member, s2, 0));

        assertThat(results).containsExactly("OK", "OK");
        List<Integer> seqs = jdbc.queryForList("SELECT seq FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'SESSION_COMPLETED' ORDER BY seq", Integer.class, f.assignmentId);
        assertThat(seqs).hasSize(2).doesNotHaveDuplicates();
        assertThat(jdbc.queryForObject("SELECT SUM(session_minutes) FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'SESSION_COMPLETED'", Integer.class, f.assignmentId)).isEqualTo(120);

        assertThat(outcome(() -> scheduleService.completeSession(f.member, s1, 1)))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(f.historyCount(f.assignmentId, "SESSION_COMPLETED")).isEqualTo(2);
    }

    @Test
    void terminalAssignmentWithAnUnknownEndTimeCannotRecordAPastSession() {
        long past = pastSession();
        jdbc.update("UPDATE task_assignments SET status = 'REVOKED', ended_reason_code = 'MEMBERSHIP_ENDED', "
                + "ended_at = NULL WHERE id = ?", f.assignmentId);

        assertThat(outcome(() -> scheduleService.completeSession(f.member, past, 0)))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(f.sessionStatus(past)).isEqualTo("CONFIRMED");
    }

    @Test
    void pastSessionOfATerminalAssignmentWithAKnownEndTimeCanStillBeRecorded() {
        long past = pastSession();
        assignmentService.revoke(f.leader, f.assignmentId, REASON);

        assertThat(outcome(() -> scheduleService.completeSession(f.member, past, 0))).isEqualTo("OK");
        assertThat(f.sessionStatus(past)).isEqualTo("COMPLETED");
    }

    @Test
    void taskCompletionDoesNotBlockRecordingAPastSession() {
        long past = pastSession();
        assignmentService.changeTaskStatus(f.member, f.assignmentId,
                new AssignmentTaskStatusRequest(TaskStatus.COMPLETED, 0));

        assertThat(f.sessionStatus(past)).as("a past CONFIRMED session is kept").isEqualTo("CONFIRMED");
        assertThat(outcome(() -> scheduleService.completeSession(f.member, past, 0))).isEqualTo("OK");
        assertThat(f.sessionStatus(past)).isEqualTo("COMPLETED");
    }
}
