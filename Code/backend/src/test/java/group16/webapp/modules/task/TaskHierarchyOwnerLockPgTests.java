package group16.webapp.modules.task;

import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.dto.TaskStatusRequest;
import group16.webapp.modules.task.service.TaskService;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * Task hierarchy guards of personal tasks under concurrency on PostgreSQL 16 (PR-T01). Every task of a personal tree
 * has the same owner, and the status change and the delete both take the owner schedule lock before reading the
 * tree, so a parent's completion and a change of its child are serialized: the second one waits, then sees the
 * first one's result and is refused when it would break the invariant (no COMPLETED parent with an open child).
 */
class TaskHierarchyOwnerLockPgTests extends PostgresContainerTest {

    @Autowired private TaskService taskService;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;
    private long user;
    private long parent;
    private long child;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc);
        user = f.insertUser("hierarchy");
        parent = task(null, "TODO");
        child = task(parent, "COMPLETED");
    }

    @AfterEach
    void cleanUp() {
        // One DELETE per owner removes parent and child together (the FK is checked at the end of the statement).
        f.cleanUp();
    }

    @Test
    void childReopenWaitsForTheParentsCompletionAndIsThenRefused() throws Exception {
        int parentVersion = version(parent);
        int childVersion = version(child);

        var outcomes = race(transactionManager, jdbc,
                () -> changeStatus(parent, TaskStatus.COMPLETED, parentVersion),
                () -> changeStatus(child, TaskStatus.TODO, childVersion));

        assertThat(outcomes).containsExactly("OK", "PARENT_FROZEN");
        assertThat(status(parent)).isEqualTo("COMPLETED");
        assertThat(status(child)).isEqualTo("COMPLETED");
    }

    @Test
    void parentCompletionWaitsForTheChildsReopenAndIsThenRefused() throws Exception {
        int parentVersion = version(parent);
        int childVersion = version(child);

        var outcomes = race(transactionManager, jdbc,
                () -> changeStatus(child, TaskStatus.TODO, childVersion),
                () -> changeStatus(parent, TaskStatus.COMPLETED, parentVersion));

        assertThat(outcomes).containsExactly("OK", "PARENT_NOT_ELIGIBLE");
        assertThat(status(parent)).isEqualTo("TODO");
        assertThat(status(child)).isEqualTo("TODO");
    }

    @Test
    void childDeleteWaitsForTheParentsCompletionAndIsThenRefused() throws Exception {
        int parentVersion = version(parent);

        var outcomes = race(transactionManager, jdbc,
                () -> changeStatus(parent, TaskStatus.COMPLETED, parentVersion),
                () -> taskService.deleteTask(user, child));

        assertThat(outcomes).containsExactly("OK", "PARENT_FROZEN");
        assertThat(jdbc.queryForObject("SELECT deleted_at IS NULL FROM tasks WHERE id = ?", Boolean.class, child))
                .isTrue();
    }

    private void changeStatus(long taskId, TaskStatus to, int version) {
        taskService.changeStatus(user, taskId, new TaskStatusRequest(to, version));
    }

    private long task(Long parentId, String status) {
        return jdbc.queryForObject("INSERT INTO tasks (owner_user_id, parent_task_id, title, description, priority, "
                + "category, estimated_duration_minutes, status) VALUES (?, ?, 'Tree', '', 'MEDIUM', 'WORK', 30, ?) "
                + "RETURNING id", Long.class, user, parentId, status);
    }

    private int version(long taskId) {
        return jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, taskId);
    }

    private String status(long taskId) {
        return jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, taskId);
    }
}
