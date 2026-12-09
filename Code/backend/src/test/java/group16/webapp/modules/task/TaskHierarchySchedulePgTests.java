package group16.webapp.modules.task;

import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.schedule.service.ScheduleService;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.dto.TaskCreateRequest;
import group16.webapp.modules.task.dto.TaskMoveRequest;
import group16.webapp.modules.task.service.TaskService;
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
 * Task hierarchy on the personal task API with the schedule on PostgreSQL 16 (PR-T03).
 *
 * <p>Q5: when a personal task gets its first live child (create under it, or move a task under it) its time is
 * released like a delete: CONFIRMED sessions with {@code endAt > now} are cancelled (TASK_BECAME_PARENT, original
 * times kept), ended and COMPLETED sessions are kept, and an open draft holding one of its PROPOSED sessions is
 * cancelled as a whole. Create and move take the owner schedule lock first, so they are serialized with Confirm and
 * with each other: two crossing moves cannot build a cycle.
 */
class TaskHierarchySchedulePgTests extends PostgresContainerTest {

    @Autowired private TaskService taskService;
    @Autowired private ScheduleService scheduleService;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;
    private long user;
    private long parent;
    private long confirmedProposal;
    private long sFuture;
    private long sPast;
    private long sDone;

    private static Instant dayAt(int plusDays, int hour) {
        return LocalDate.now(Fixture.ZONE).plusDays(plusDays).atTime(hour, 0).atZone(Fixture.ZONE).toInstant();
    }

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc);
        user = f.insertUser("tree");
        int tomorrow = LocalDate.now(Fixture.ZONE).plusDays(1).getDayOfWeek().getValue();
        jdbc.update("INSERT INTO availability_rules (user_id, day_of_week, start_time, end_time) "
                + "VALUES (?, ?, TIME '10:00', TIME '11:00')", user, tomorrow);
        parent = task("Parent", null);
        confirmedProposal = f.proposal(user, "CONFIRMED");
        sFuture = f.session(confirmedProposal, parent, user, null, dayAt(1, 10), dayAt(1, 11), "CONFIRMED");
        sPast = f.session(confirmedProposal, parent, user, null, dayAt(-1, 10), dayAt(-1, 11), "CONFIRMED");
        sDone = f.session(confirmedProposal, parent, user, null, dayAt(-2, 10), dayAt(-2, 11), "COMPLETED");
        jdbc.update("UPDATE schedule_sessions SET completed_at = end_at WHERE id = ?", sDone);
    }

    @AfterEach
    void cleanUp() {
        // One DELETE per owner removes parents and children together (the FK is checked at the end of the statement):
        // every task of a personal tree has the same owner.
        f.cleanUp();
    }

    @Test
    void firstChildReleasesTheParentsFutureTime_keepsHistory_andCancelsTheDraft() {
        long[] d = draft(parent, dayAt(2, 10), dayAt(2, 11));

        long child = createChild("Child", parent);

        assertThat(f.sessionStatus(sFuture)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(sFuture)).isEqualTo("TASK_BECAME_PARENT");
        assertThat(jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE id = ?", java.sql.Timestamp.class,
                sFuture).toInstant()).as("original times kept").isEqualTo(dayAt(1, 10));
        assertThat(f.sessionStatus(sPast)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(sDone)).isEqualTo("COMPLETED");
        assertThat(f.proposalStatus(d[0])).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(d[1])).isEqualTo("TASK_BECAME_PARENT");
        assertThat(parentOf(child)).isEqualTo(parent);
    }

    @Test
    void aSecondChildReleasesNothingMore() {
        createChild("First", parent);
        long later = f.session(confirmedProposal, parent, user, null, dayAt(3, 10), dayAt(3, 11), "CONFIRMED");

        createChild("Second", parent);

        assertThat(f.sessionStatus(later)).isEqualTo("CONFIRMED");
    }

    @Test
    void movingATaskUnderALeafReleasesThatLeafsTime_andTheMovedTaskKeepsItsOwn() {
        long other = task("Other", null);
        long otherFuture = f.session(confirmedProposal, other, user, null, dayAt(3, 10), dayAt(3, 11), "CONFIRMED");

        taskService.moveTask(user, other, new TaskMoveRequest(parent, 0));

        assertThat(f.sessionStatus(sFuture)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(sFuture)).isEqualTo("TASK_BECAME_PARENT");
        assertThat(f.sessionStatus(otherFuture)).isEqualTo("CONFIRMED");
        assertThat(parentOf(other)).isEqualTo(parent);
    }

    @Test
    void otherTasksAndADraftWithoutTheParentAreLeftAlone() {
        long other = task("Other", null);
        long[] otherDraft = draft(other, dayAt(1, 10), dayAt(1, 11));

        createChild("Child", parent);

        assertThat(f.proposalStatus(otherDraft[0])).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(otherDraft[1])).isEqualTo("PROPOSED");
    }

    @Test
    void aParentIsNeverSchedulableAgain_itsChildrenAre() {
        long child = createChild("Child", parent);
        long other = task("Other", null);

        assertThat(schedulableIds(List.of())).as("personal query")
                .contains(child, other).doesNotContain(parent);
        assertThat(schedulableIds(List.of(-1L))).as("query with accepted group tasks")
                .contains(child, other).doesNotContain(parent);

        // The parent is schedulable again once its last live child is gone (it is a leaf, Q10).
        jdbc.update("UPDATE tasks SET deleted_at = now() WHERE id = ?", child);
        assertThat(schedulableIds(List.of())).contains(parent).doesNotContain(child);
    }

    // ------------------------------------------------------------------------------------- owner lock races

    @Test
    void crossingMovesAreSerialized_theSecondOneSeesTheCycle() throws Exception {
        long a = task("A", null);
        long b = task("B", null);

        List<String> results = race(transactionManager, jdbc,
                () -> taskService.moveTask(user, a, new TaskMoveRequest(b, 0)),
                () -> taskService.moveTask(user, b, new TaskMoveRequest(a, 0)));

        assertThat(results).containsExactly("OK", "HIERARCHY_CYCLE");
        assertThat(parentOf(a)).isEqualTo(b);
        assertThat(parentOf(b)).isNull();
    }

    @Test
    void createChildCommitsFirst_theWaitingConfirmOfTheParentsDraftIsRejected() throws Exception {
        jdbc.update("DELETE FROM schedule_sessions WHERE id = ?", sFuture);
        long[] d = draft(parent, dayAt(1, 10), dayAt(1, 11));

        // race() fails unless the Confirm really waits on a lock held by the open create (the owner lock).
        List<String> results = race(transactionManager, jdbc,
                () -> createChild("Child", parent),
                () -> scheduleService.confirmProposal(user, d[0], new ConfirmRequest(0)));

        assertThat(results).containsExactly("OK", "DATA_CONFLICT");
        assertThat(f.proposalStatus(d[0])).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_sessions WHERE task_id = ? "
                + "AND status = 'CONFIRMED' AND end_at > now()", Integer.class, parent)).isZero();
    }

    // ---------------------------------------------------------------------------------------------- helpers

    private long createChild(String title, long parentId) {
        return taskService.createTask(user, new TaskCreateRequest(title, null, null, TaskPriority.MEDIUM,
                TaskCategory.WORK, 30, parentId)).id();
    }

    private long task(String title, Long parentId) {
        return jdbc.queryForObject("INSERT INTO tasks (owner_user_id, parent_task_id, title, description, priority, "
                + "category, estimated_duration_minutes) VALUES (?, ?, ?, '', 'MEDIUM', 'WORK', 60) RETURNING id",
                Long.class, user, parentId, title);
    }

    private long[] draft(long task, Instant start, Instant end) {
        long proposal = f.proposal(user, "PROPOSED");
        long session = f.session(proposal, task, user, null, start, end, "PROPOSED");
        return new long[] {proposal, session};
    }

    private List<Long> schedulableIds(List<Long> acceptedGroupTaskIds) {
        return taskService.schedulableTasks(user, acceptedGroupTaskIds).stream()
                .map(group16.webapp.modules.task.api.SchedulableTask::taskId).toList();
    }

    private Long parentOf(long taskId) {
        return jdbc.queryForObject("SELECT parent_task_id FROM tasks WHERE id = ?", Long.class, taskId);
    }
}
