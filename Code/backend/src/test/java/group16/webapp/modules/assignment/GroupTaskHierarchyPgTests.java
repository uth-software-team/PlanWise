package group16.webapp.modules.assignment;

import static group16.webapp.support.PgLockCoordinator.Fixture.tomorrowAt;
import static group16.webapp.support.PgLockCoordinator.outcome;
import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.dto.AssignmentReopenRequest;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.service.AssignmentService;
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

import java.time.Instant;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Task hierarchy on group tasks with PostgreSQL 16 (PR-T04).
 *
 * <p>Q5 + Q14: a group task's first child cancels the not-ended sessions of the parent's in-effect assignment (reason
 * TASK_BECAME_PARENT, ended and COMPLETED sessions kept, an affected draft cancelled) and writes one
 * TASK_BECAME_PARENT history row, without a notification. A′ (Q12): a parent's completion holds the group FOR UPDATE,
 * the child create holds it FOR UPDATE too, and every other status path at least FOR SHARE, so a parent can never end
 * up COMPLETED with an open child. The races hold the first operation's transaction open, check that the second one
 * really waits on a lock ({@code pg_stat_activity}), then commit the first.
 */
class GroupTaskHierarchyPgTests extends PostgresContainerTest {

    @Autowired private AssignmentService assignmentService;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;
    /** The parent: {@code f.taskId}, assigned to {@code f.member} (ACCEPTED, {@code f.assignmentId}). */
    private long parent;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed();
        parent = f.taskId;
    }

    @AfterEach
    void cleanUp() {
        // One DELETE for all fixture owners: the FK of a child is checked at the end of the statement.
        f.cleanUp();
    }

    // ------------------------------------------------------------------------------------------ Q5 and Q14

    @Test
    void firstChildReleasesTheParentAssigneesFutureTime_writesHistory_noNotification() {
        long confirmed = f.proposal(f.member, "CONFIRMED");
        long future = f.session(confirmed, parent, f.member, f.assignmentId, tomorrowAt(9), tomorrowAt(10),
                "CONFIRMED");
        long past = f.session(confirmed, parent, f.member, f.assignmentId, Instant.now().minusSeconds(7200),
                Instant.now().minusSeconds(3600), "CONFIRMED");
        long draft = f.proposal(f.member, "PROPOSED");
        long proposed = f.session(draft, parent, f.member, f.assignmentId, tomorrowAt(11), tomorrowAt(12),
                "PROPOSED");
        int notificationsBefore = notifications(f.member);

        long child = createChild("Child", f.other);

        assertThat(f.sessionStatus(future)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(future)).isEqualTo("TASK_BECAME_PARENT");
        assertThat(f.sessionStatus(past)).isEqualTo("CONFIRMED");
        assertThat(f.proposalStatus(draft)).isEqualTo("CANCELLED");
        assertThat(f.sessionStatus(proposed)).isEqualTo("CANCELLED");
        assertThat(f.historyCount(f.assignmentId, "TASK_BECAME_PARENT")).isEqualTo(1);
        assertThat(f.assignmentStatus(f.assignmentId)).as("the parent's assignment stays").isEqualTo("ACCEPTED");
        assertThat(notifications(f.member)).as("no notification for Q14").isEqualTo(notificationsBefore);
        assertThat(parentOf(child)).isEqualTo(parent);

        // A second child releases nothing more and writes no second row.
        long later = f.session(confirmed, parent, f.member, f.assignmentId, tomorrowAt(14), tomorrowAt(15),
                "CONFIRMED");
        createChild("Second", f.other);
        assertThat(f.sessionStatus(later)).isEqualTo("CONFIRMED");
        assertThat(f.historyCount(f.assignmentId, "TASK_BECAME_PARENT")).isEqualTo(1);
    }

    @Test
    void aParentWithoutAnAssignmentGetsAChild_withoutAHistoryRow() {
        long unassigned = f.groupTask("Unassigned", 60);

        long child = createChild(unassigned, "Child", f.other);

        assertThat(parentOf(child)).isEqualTo(unassigned);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM assignment_history WHERE task_id = ? "
                + "AND event_type = 'TASK_BECAME_PARENT'", Integer.class, unassigned)).isZero();
    }

    // ------------------------------------------------------------------------------------------- A′ races

    @Test
    void parentCompletionFirst_theWaitingChildReopenSeesAFrozenParent() throws Exception {
        long child = completedChild();

        List<String> results = race(transactionManager, jdbc,
                () -> complete(f.member, f.assignmentId, version(parent)),
                () -> assignmentService.reopen(f.leader, assignmentOf(child),
                        new AssignmentReopenRequest("Redo it", version(child))));

        assertThat(results).containsExactly("OK", ErrorCode.PARENT_FROZEN.name());
        assertThat(status(parent)).isEqualTo("COMPLETED");
        assertThat(status(child)).isEqualTo("COMPLETED");
    }

    @Test
    void childReopenFirst_theWaitingParentCompletionSeesAnOpenChild() throws Exception {
        long child = completedChild();

        // Without A′ the completion would not wait here (it takes other assignment and task rows).
        List<String> results = race(transactionManager, jdbc,
                () -> assignmentService.reopen(f.leader, assignmentOf(child),
                        new AssignmentReopenRequest("Redo it", version(child))),
                () -> complete(f.member, f.assignmentId, version(parent)));

        assertThat(results).containsExactly("OK", ErrorCode.PARENT_NOT_ELIGIBLE.name());
        assertThat(status(parent)).isEqualTo("TODO");
        assertThat(status(child)).isEqualTo("TODO");
    }

    @Test
    void leafCompletionFirst_theWaitingChildCreateSeesAFrozenParent() throws Exception {
        List<String> results = race(transactionManager, jdbc,
                () -> complete(f.member, f.assignmentId, version(parent)),
                () -> createChild("Late child", f.other));

        assertThat(results).containsExactly("OK", ErrorCode.PARENT_FROZEN.name());
        assertThat(status(parent)).isEqualTo("COMPLETED");
        assertThat(children(parent)).isZero();
    }

    @Test
    void childCreateFirst_theWaitingCompletionOfTheFormerLeafIsAConflict() throws Exception {
        // The completion reads "leaf" before the child commits, so it takes the group FOR SHARE; after the lock it
        // sees the child and refuses instead of completing a parent under the shared lock.
        List<String> results = race(transactionManager, jdbc,
                () -> createChild("Child", f.other),
                () -> complete(f.member, f.assignmentId, version(parent)));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(status(parent)).isEqualTo("TODO");
        assertThat(children(parent)).isEqualTo(1);
    }

    @Test
    void twoConcurrentFirstChildren_releaseAndRecordOnce() throws Exception {
        // The second create waits on the group FOR UPDATE before it decides whether the parent is new (Q-B), so only
        // the first one releases the parent's time and writes TASK_BECAME_PARENT.
        List<String> results = race(transactionManager, jdbc,
                () -> createChild("First", f.other),
                () -> createChild("Second", f.other));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(children(parent)).isEqualTo(2);
        assertThat(f.historyCount(f.assignmentId, "TASK_BECAME_PARENT")).isEqualTo(1);
    }

    // ----------------------------------------------------------------------------- precheck before release

    @Test
    void anIneligibleParentCompletionFailsBeforeTouchingTheSchedule() throws Exception {
        createChild("Open child", f.other);
        long draft = f.proposal(f.member, "PROPOSED");
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            // Another transaction holds the parent assignee's draft row: the session release would wait on it.
            Future<?> holder = executor.submit(() -> tx.executeWithoutResult(s -> {
                jdbc.queryForObject("SELECT id FROM schedule_proposals WHERE id = ? FOR UPDATE", Long.class, draft);
                locked.countDown();
                try {
                    release.await(20, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }));
            assertThat(locked.await(20, TimeUnit.SECONDS)).isTrue();

            Future<String> completion = executor.submit(() -> outcome(
                    () -> complete(f.member, f.assignmentId, version(parent))));

            assertThat(completion.get(10, TimeUnit.SECONDS)).isEqualTo(ErrorCode.PARENT_NOT_ELIGIBLE.name());
            release.countDown();
            holder.get(20, TimeUnit.SECONDS);
        } finally {
            release.countDown();
            executor.shutdownNow();
        }
        assertThat(f.proposalStatus(draft)).isEqualTo("PROPOSED");
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private long createChild(String title, long assignee) {
        return createChild(parent, title, assignee);
    }

    private long createChild(long parentId, String title, long assignee) {
        return assignmentService.create(f.leader, new AssignmentCreateRequest(assignee,
                new AssignmentCreateRequest.NewGroupTask(f.groupId, title, null, null, "MEDIUM", "PROJECT", 30, null,
                        null, parentId), null)).task().taskId();
    }

    /** A COMPLETED child of the parent with an ACCEPTED assignment of {@code f.other}. */
    private long completedChild() {
        long child = jdbc.queryForObject("INSERT INTO tasks (owner_user_id, group_id, parent_task_id, title, "
                + "description, priority, category, estimated_duration_minutes, status) VALUES (?, ?, ?, 'Child', '', "
                + "'HIGH', 'PROJECT', 30, 'COMPLETED') RETURNING id", Long.class, f.leader, f.groupId, parent);
        f.assignment(child, f.other, "ACCEPTED", 30);
        return child;
    }

    private void complete(long caller, long assignmentId, int version) {
        assignmentService.changeTaskStatus(caller, assignmentId,
                new AssignmentTaskStatusRequest(TaskStatus.COMPLETED, version));
    }

    private long assignmentOf(long taskId) {
        return jdbc.queryForObject("SELECT id FROM task_assignments WHERE task_id = ? "
                + "AND status IN ('PENDING', 'ACCEPTED')", Long.class, taskId);
    }

    private int version(long taskId) {
        return jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, taskId);
    }

    private String status(long taskId) {
        return jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, taskId);
    }

    private Long parentOf(long taskId) {
        return jdbc.queryForObject("SELECT parent_task_id FROM tasks WHERE id = ?", Long.class, taskId);
    }

    private int children(long taskId) {
        return jdbc.queryForObject("SELECT count(*) FROM tasks WHERE parent_task_id = ? AND deleted_at IS NULL",
                Integer.class, taskId);
    }

    private int notifications(long userId) {
        return jdbc.queryForObject("SELECT count(*) FROM notifications WHERE user_id = ?", Integer.class, userId);
    }
}
