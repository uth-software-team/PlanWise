package group16.webapp.modules.schedule.service;

import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.schedule.dto.GenerateScheduleRequest;
import group16.webapp.modules.schedule.dto.ProposalBatchResponse;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.dto.TaskStatusRequest;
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

/**
 * Audit TGE-01 on PostgreSQL 16: moving a personal task T to COMPLETED or CANCELLED releases the time its sessions
 * still occupy, with the QA BUG-09 policy of {@link TaskDeleteSchedulePgTests}: CONFIRMED sessions with
 * {@code endAt > now} are cancelled (reason TASK_COMPLETED / TASK_CANCELLED, original times kept), ended and COMPLETED
 * sessions are kept, an open draft holding a PROPOSED session of T is cancelled as a whole, and the status change is
 * serialized with Confirm by the owner schedule lock. A change to an open status (to do, in progress) releases nothing.
 */
class TaskStatusEndSchedulePgTests extends PostgresContainerTest {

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
        user = f.insertUser("taskend");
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

    private String proposalCancelReason(long proposal) {
        return jdbc.queryForObject("SELECT cancel_reason FROM schedule_proposals WHERE id = ?", String.class, proposal);
    }

    private int taskVersion(long task) {
        return jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, task);
    }

    private void changeStatus(TaskStatus status) {
        taskService.changeStatus(user, taskT, new TaskStatusRequest(status, taskVersion(taskT)));
    }

    private ProposalBatchResponse generateTomorrow() {
        return scheduleService.generateProposal(user, new GenerateScheduleRequest(dayAt(1, 0, 0), dayAt(2, 0, 0), null));
    }

    @Test
    void completeCancelsFutureSessionsAndTheDraft_keepsHistory_andGenerateReusesTheHour() {
        long[] d = draft(taskT, dayAt(2, 10, 0), dayAt(2, 11, 0));

        changeStatus(TaskStatus.COMPLETED);

        assertThat(f.sessionStatus(sFuture)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(sFuture)).isEqualTo("TASK_COMPLETED");
        assertThat(jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE id = ?",
                java.sql.Timestamp.class, sFuture).toInstant()).as("original times kept").isEqualTo(dayAt(1, 10, 0));
        assertThat(f.sessionStatus(sPast)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(sDone)).isEqualTo("COMPLETED");
        assertThat(f.proposalStatus(confirmedProposal)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CANCELLED");
        assertThat(f.proposalStatus(d[0])).isEqualTo("CANCELLED");
        assertThat(proposalCancelReason(d[0])).isEqualTo("TASK_COMPLETED");

        ProposalBatchResponse batch = generateTomorrow();
        assertThat(batch.sessions()).singleElement().satisfies(s -> {
            assertThat(s.taskId()).isEqualTo(taskT2);
            assertThat(s.startAt()).isEqualTo(dayAt(1, 10, 0));
        });
    }

    @Test
    void cancelUsesTheTaskCancelledReason_andCancelsASessionInProgress() {
        Instant now = Instant.now();
        long running = f.session(confirmedProposal, taskT, user, null, now.minusSeconds(1800), now.plusSeconds(1800),
                "CONFIRMED");

        changeStatus(TaskStatus.CANCELLED);

        assertThat(f.sessionStatus(sFuture)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(sFuture)).isEqualTo("TASK_CANCELLED");
        assertThat(f.sessionStatus(running)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(running)).isEqualTo("TASK_CANCELLED");
        assertThat(f.sessionStatus(sPast)).isEqualTo("CONFIRMED");
    }

    @Test
    void openStatusesReleaseNothing() {
        long[] d = draft(taskT, dayAt(2, 10, 0), dayAt(2, 11, 0));

        changeStatus(TaskStatus.IN_PROGRESS);
        changeStatus(TaskStatus.TODO);

        assertThat(f.sessionStatus(sFuture)).isEqualTo("CONFIRMED");
        assertThat(f.proposalStatus(d[0])).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("PROPOSED");
    }

    @Test
    void otherTasksSessionsAndADraftWithoutTheTaskAreLeftAlone() {
        long[] other = draft(taskT2, dayAt(1, 10, 0), dayAt(1, 11, 0));
        long otherConfirmed = f.session(confirmedProposal, taskT2, user, null, dayAt(3, 10, 0), dayAt(3, 11, 0),
                "CONFIRMED");

        changeStatus(TaskStatus.COMPLETED);

        assertThat(f.proposalStatus(other[0])).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(other[1])).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(otherConfirmed)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(sFuture)).isEqualTo("CANCELLED");
    }

    @Test
    void staleVersionChangesNothing() {
        int stale = taskVersion(taskT) + 1;

        assertThat(PgLockCoordinator.outcome(() -> taskService.changeStatus(user, taskT,
                new TaskStatusRequest(TaskStatus.COMPLETED, stale)))).isEqualTo("STALE_VERSION");

        assertThat(f.sessionStatus(sFuture)).isEqualTo("CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, taskT))
                .isEqualTo("TODO");
    }

    // ------------------------------------------------------------------------- Complete vs Confirm (owner lock)

    @Test
    void completeCommitsFirst_theWaitingConfirmIsRejected() throws Exception {
        jdbc.update("DELETE FROM schedule_sessions WHERE id = ?", sFuture);
        long[] d = draft(taskT, dayAt(1, 10, 0), dayAt(1, 11, 0));
        int version = taskVersion(taskT);

        // race() fails unless the Confirm really waits on a lock held by the open status change (the owner lock).
        List<String> results = race(transactionManager, jdbc,
                () -> taskService.changeStatus(user, taskT, new TaskStatusRequest(TaskStatus.COMPLETED, version)),
                () -> scheduleService.confirmProposal(user, d[0], new ConfirmRequest(0)));

        // The status change cancelled the draft that held T's session, so the waiting Confirm sees a finished batch.
        assertThat(results).containsExactly("OK", "DATA_CONFLICT");
        assertThat(f.proposalStatus(d[0])).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_sessions WHERE user_id = ? AND task_id = ? "
                + "AND status = 'CONFIRMED' AND end_at > now()", Integer.class, user, taskT)).isZero();
    }
}
