package group16.webapp.modules.schedule.service;

import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.dto.ConflictErrorDto;
import group16.webapp.common.dto.ConflictErrorResponse;
import group16.webapp.common.exception.AppException;
import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.schedule.dto.GenerateScheduleRequest;
import group16.webapp.modules.schedule.dto.ProposalBatchResponse;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.dto.TaskUpdateRequest;
import group16.webapp.modules.task.service.TaskService;
import group16.webapp.support.PgLockCoordinator;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.stream.Collectors;

/**
 * QA BUG-09 on PostgreSQL 16: soft delete of a personal task T releases the time its sessions still occupy.
 *
 * <p>The owner's only availability is tomorrow 10:00-11:00 (Asia/Ho_Chi_Minh, the user default), occupied by a
 * CONFIRMED session of T; T also has a past CONFIRMED and a COMPLETED session. T2 (60 minutes) can only be placed in
 * T's hour. Policy (TV1, 2026-12-03): CONFIRMED sessions with {@code endAt > now} are cancelled (TASK_DELETED,
 * original times kept), ended and COMPLETED sessions are kept, an open draft holding a PROPOSED session of T is
 * cancelled as a whole, conflicts of cancelled sessions are resolved, and Delete is serialized with Confirm by the
 * owner schedule lock.
 */
class TaskDeleteSchedulePgTests extends PostgresContainerTest {

    @Autowired private ScheduleService scheduleService;
    @Autowired private TaskService taskService;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;
    private long user;
    private long taskT;
    private long taskT2;
    private long confirmedProposal;
    private long sFuture;
    private long sPast;
    private long sDone;

    private static Instant dayAt(int plusDays, int hour, int minute) {
        return LocalDate.now(Fixture.ZONE).plusDays(plusDays).atTime(hour, minute).atZone(Fixture.ZONE).toInstant();
    }

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc);
        user = f.insertUser("delete");
        int tomorrow = LocalDate.now(Fixture.ZONE).plusDays(1).getDayOfWeek().getValue();
        jdbc.update("INSERT INTO availability_rules (user_id, day_of_week, start_time, end_time) "
                + "VALUES (?, ?, TIME '10:00', TIME '11:00')", user, tomorrow);
        taskT = personalTask("T", 240);
        taskT2 = personalTask("T2", 60);
        confirmedProposal = f.proposal(user, "CONFIRMED");
        sFuture = f.session(confirmedProposal, taskT, user, null, dayAt(1, 10, 0), dayAt(1, 11, 0), "CONFIRMED");
        sPast = f.session(confirmedProposal, taskT, user, null, dayAt(-1, 10, 0), dayAt(-1, 11, 0), "CONFIRMED");
        sDone = f.session(confirmedProposal, taskT, user, null, dayAt(-2, 10, 0), dayAt(-2, 11, 0), "COMPLETED");
        jdbc.update("UPDATE schedule_sessions SET completed_at = end_at WHERE id = ?", sDone);
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    private long personalTask(String title, int estimate) {
        return jdbc.queryForObject("INSERT INTO tasks (owner_user_id, title, description, priority, category, "
                + "estimated_duration_minutes) VALUES (?, ?, '', 'HIGH', 'STUDY', ?) RETURNING id",
                Long.class, user, title, estimate);
    }

    private long[] draft(long task, Instant start, Instant end) {
        long proposal = f.proposal(user, "PROPOSED");
        long session = f.session(proposal, task, user, null, start, end, "PROPOSED");
        return new long[] {proposal, session};
    }

    private Instant startOf(long session) {
        return jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE id = ?", java.sql.Timestamp.class,
                session).toInstant();
    }

    private String proposalCancelReason(long proposal) {
        return jdbc.queryForObject("SELECT cancel_reason FROM schedule_proposals WHERE id = ?", String.class, proposal);
    }

    private List<String> conflicts() {
        return jdbc.queryForList("SELECT session_id || ':' || reason_code || ':' || status FROM schedule_conflicts "
                + "WHERE owner_user_id = ? ORDER BY id", String.class, user);
    }

    private ProposalBatchResponse generateTomorrow() {
        return scheduleService.generateProposal(user, new GenerateScheduleRequest(dayAt(1, 0, 0), dayAt(2, 0, 0), null));
    }

    @Test
    void deleteCancelsFutureSessionsAndTheDraft_keepsHistory_resolvesConflicts_andGenerateReusesTheHour() {
        long[] d = draft(taskT, dayAt(2, 10, 0), dayAt(2, 11, 0));
        // An ACTIVE conflict on the future session through a real writer (T's deadline moves to tomorrow 10:30).
        taskService.updateTask(user, taskT, new TaskUpdateRequest("T", "", dayAt(1, 10, 30),
                TaskPriority.HIGH, TaskCategory.STUDY, 240, null, 0));
        assertThat(conflicts()).containsExactly(sFuture + ":DEADLINE_EXCEEDED:ACTIVE");

        taskService.deleteTask(user, taskT);

        assertThat(f.sessionStatus(sFuture)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(sFuture)).isEqualTo("TASK_DELETED");
        assertThat(startOf(sFuture)).as("original times kept").isEqualTo(dayAt(1, 10, 0));
        assertThat(f.sessionStatus(sPast)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(sDone)).isEqualTo("COMPLETED");
        assertThat(f.proposalStatus(confirmedProposal)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(d[1])).isEqualTo("TASK_DELETED");
        assertThat(f.proposalStatus(d[0])).isEqualTo("CANCELLED");
        assertThat(proposalCancelReason(d[0])).isEqualTo("TASK_DELETED");
        assertThat(conflicts()).containsExactly(sFuture + ":DEADLINE_EXCEEDED:RESOLVED");
        assertThat(scheduleService.getCalendarSessions(user, dayAt(-3, 0, 0), dayAt(3, 0, 0)))
                .extracting(ProposalBatchResponse.ProposedSession::sessionId)
                .containsExactlyInAnyOrder(sPast, sDone);

        ProposalBatchResponse batch = generateTomorrow();
        assertThat(batch.sessions()).singleElement().satisfies(s -> {
            assertThat(s.taskId()).isEqualTo(taskT2);
            assertThat(s.startAt()).isEqualTo(dayAt(1, 10, 0));
            assertThat(s.endAt()).isEqualTo(dayAt(1, 11, 0));
        });
    }

    @Test
    void controlWithoutDelete_theHourIsTaken() {
        ProposalBatchResponse batch = generateTomorrow();
        assertThat(batch.sessions()).noneMatch(s -> s.taskId() == taskT2);
    }

    @Test
    void aSessionInProgressIsCancelled() {
        Instant now = Instant.now();
        long running = f.session(confirmedProposal, taskT, user, null, now.minusSeconds(1800), now.plusSeconds(1800),
                "CONFIRMED");

        taskService.deleteTask(user, taskT);

        assertThat(f.sessionStatus(running)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(running)).isEqualTo("TASK_DELETED");
    }

    @Test
    void aDraftWithoutTheTaskAndOtherTasksSessionsAreLeftAlone() {
        long[] other = draft(taskT2, dayAt(1, 10, 0), dayAt(1, 11, 0));
        long otherConfirmed = f.session(confirmedProposal, taskT2, user, null, dayAt(3, 10, 0), dayAt(3, 11, 0),
                "CONFIRMED");

        taskService.deleteTask(user, taskT);

        assertThat(f.proposalStatus(other[0])).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(other[1])).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(otherConfirmed)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(sFuture)).isEqualTo("CANCELLED");
    }

    // ------------------------------------------------------------------------- Delete vs Confirm (owner lock)

    private static String outcome(Runnable action) {
        try {
            action.run();
            return "OK";
        } catch (AppException e) {
            String detail = e.getData() instanceof ConflictErrorResponse r
                    ? r.conflicts().stream().map(ConflictErrorDto::code).map(Enum::name)
                            .collect(Collectors.joining(",", " [", "]"))
                    : "";
            return e.getErrorCode().name() + detail;
        } catch (RuntimeException e) {
            return PgLockCoordinator.outcome(() -> { throw e; });
        }
    }

    /** Draft only: the seeded CONFIRMED tomorrow-10:00 session is removed so the draft can be confirmed. */
    private long[] raceDraft() {
        jdbc.update("DELETE FROM schedule_sessions WHERE id = ?", sFuture);
        return draft(taskT, dayAt(1, 10, 0), dayAt(1, 11, 0));
    }

    private Runnable deleteT() {
        return () -> taskService.deleteTask(user, taskT);
    }

    private Runnable confirm(long proposal) {
        return () -> scheduleService.confirmProposal(user, proposal, new ConfirmRequest(0));
    }

    @Test
    void deleteCommitsFirst_theWaitingConfirmIsRejected() throws Exception {
        long[] d = raceDraft();

        // race() fails unless the Confirm really waits on a lock held by the open Delete (the owner lock).
        List<String> results = race(transactionManager, jdbc, deleteT(), confirm(d[0]));

        // Delete cancelled the draft that held T's session, so the waiting Confirm sees a finished batch.
        assertThat(results).containsExactly("OK", "DATA_CONFLICT");
        assertThat(f.proposalStatus(d[0])).isEqualTo("CANCELLED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_sessions WHERE user_id = ? AND task_id = ? "
                + "AND status = 'CONFIRMED' AND end_at > now()", Integer.class, user, taskT)).isZero();
    }

    @Test
    void confirmCommitsFirst_theWaitingDeleteCancelsTheConfirmedSession() throws Exception {
        long[] d = raceDraft();

        List<String> results = race(transactionManager, jdbc, confirm(d[0]), deleteT());

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(d[1])).isEqualTo("TASK_DELETED");
        assertThat(f.proposalStatus(d[0])).isEqualTo("CONFIRMED");
    }

    @Test
    void sequential_confirmThenDelete_cancelsTheSession() {
        long[] d = raceDraft();

        assertThat(outcome(confirm(d[0]))).isEqualTo("OK");
        assertThat(outcome(deleteT())).isEqualTo("OK");

        assertThat(f.sessionStatus(d[1])).isEqualTo("CANCELLED");
    }

    @Test
    void sequential_deleteThenConfirm_confirmIsRejectedAndTheDraftIsAlreadyCancelled() {
        long[] d = raceDraft();

        assertThat(outcome(deleteT())).isEqualTo("OK");
        // The draft held T's session, so Delete cancelled it; Confirm then finds no PROPOSED batch.
        assertThat(f.proposalStatus(d[0])).isEqualTo("CANCELLED");
        assertThat(outcome(confirm(d[0]))).contains("DATA_CONFLICT");
    }

    /**
     * No draft when Delete starts, so Delete locks no draft row. A draft of T is created and confirmed while Delete
     * still holds its transaction: only the owner schedule lock makes Confirm wait and then see T deleted. Without
     * it, Confirm would commit a session of a deleted task that Delete never saw.
     */
    @Test
    void noDraftWhenDeleteStarts_aConfirmThatStartsLaterWaitsAndIsRejected() throws Exception {
        jdbc.update("DELETE FROM schedule_sessions WHERE id = ?", sFuture);
        long[][] created = new long[1][];

        List<String> results = race(transactionManager, jdbc, deleteT(), () -> {
            created[0] = draft(taskT, dayAt(1, 10, 0), dayAt(1, 11, 0));
            confirm(created[0][0]).run();
        });

        assertThat(results).containsExactly("OK", "CONSTRAINT_VIOLATION");
        assertThat(f.sessionStatus(created[0][1])).isEqualTo("PROPOSED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_sessions WHERE user_id = ? AND task_id = ? "
                + "AND status = 'CONFIRMED' AND end_at > now()", Integer.class, user, taskT)).isZero();
    }
}
