package group16.webapp.db;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.modules.task.api.TaskLimits;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * V24 task hierarchy on real PostgreSQL 16 (PR-T02): the parent column, its self-referencing foreign key without
 * cascade, the not-self CHECK, the parent index, the widened assignment_history event_type CHECK,
 * and the bounded recursive reads of {@link TaskRepository} on PostgreSQL. A rejected statement is the last one in
 * its test because PostgreSQL aborts the transaction after an error. Data changes roll back after each test.
 */
@Transactional
class TaskHierarchyMigrationPgTests extends PostgresContainerTest {

    private static final int READ_STEPS = TaskLimits.HIERARCHY_MAX_DEPTH + 1;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TaskRepository repository;

    // ---------------------------------------------------------------- migration

    @Test
    void v24IsAppliedSuccessfully() {
        assertThat(jdbc.queryForObject(
                "SELECT success FROM flyway_schema_history WHERE version = '24'", Boolean.class)).isTrue();
    }

    @Test
    void parentColumnIsNullableBigintAndNewTasksAreRoots() {
        Map<String, Object> column = jdbc.queryForMap("SELECT data_type, is_nullable FROM information_schema.columns "
                + "WHERE table_name = 'tasks' AND column_name = 'parent_task_id'");
        assertThat(column).containsEntry("data_type", "bigint").containsEntry("is_nullable", "YES");

        long taskId = insertTask(insertUser("pg-th-root@example.com"), null);
        assertThat(jdbc.queryForObject("SELECT parent_task_id FROM tasks WHERE id = ?", Long.class, taskId)).isNull();
    }

    @Test
    void parentForeignKeyHasNoCascade() {
        Map<String, Object> fk = jdbc.queryForMap("SELECT confdeltype, confupdtype FROM pg_constraint "
                + "WHERE conname = 'fk_tasks_parent'");
        // 'a' = NO ACTION: deleting or re-keying a parent that still has children fails; nothing cascades.
        assertThat(fk).containsEntry("confdeltype", "a").containsEntry("confupdtype", "a");
    }

    @Test
    void childOfAnUnknownParentIsRejected() {
        long userId = insertUser("pg-th-unknown@example.com");
        assertRejected(() -> insertTask(userId, -1L), "fk_tasks_parent");
    }

    @Test
    void taskCannotBeItsOwnParent() {
        long taskId = insertTask(insertUser("pg-th-self@example.com"), null);
        assertRejected(() -> jdbc.update("UPDATE tasks SET parent_task_id = id WHERE id = ?", taskId),
                "ck_tasks_parent_not_self");
    }

    @Test
    void hardDeleteOfAParentWithChildrenFails() {
        long userId = insertUser("pg-th-hard-delete@example.com");
        long parentId = insertTask(userId, null);
        insertTask(userId, parentId);
        assertRejected(() -> jdbc.update("DELETE FROM tasks WHERE id = ?", parentId), "fk_tasks_parent");
    }

    @Test
    void softDeletedChildStillBlocksHardDeleteOfItsParent() {
        long userId = insertUser("pg-th-hard-delete-soft@example.com");
        long parentId = insertTask(userId, null);
        jdbc.update("UPDATE tasks SET deleted_at = now() WHERE id = ?", insertTask(userId, parentId));
        assertRejected(() -> jdbc.update("DELETE FROM tasks WHERE id = ?", parentId), "fk_tasks_parent");
    }

    @Test
    void parentIndexCoversDeletedRowsSoTheForeignKeyCheckCanUseIt() {
        // The lookup PostgreSQL runs for the NO ACTION check, planned generically (parameter unknown), uses the index.
        jdbc.execute("SET LOCAL enable_seqscan = off");
        jdbc.execute("SET LOCAL plan_cache_mode = force_generic_plan");
        jdbc.execute("PREPARE th_fk_lookup(bigint) AS "
                + "SELECT 1 FROM ONLY tasks x WHERE $1 = parent_task_id FOR KEY SHARE OF x");
        // No finally: after a failed EXPLAIN the transaction is aborted and DEALLOCATE would hide the real error.
        String plan = String.join("\n", jdbc.queryForList("EXPLAIN EXECUTE th_fk_lookup(1)", String.class));
        jdbc.execute("DEALLOCATE th_fk_lookup");
        assertThat(plan).containsPattern("idx_tasks_parent\\b");

        String definition = jdbc.queryForObject(
                "SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_tasks_parent'", String.class);
        assertThat(definition)
                .contains("(parent_task_id)")
                .contains("parent_task_id IS NOT NULL")
                .doesNotContain("deleted_at");
    }

    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"CREATED", "ACCEPTED", "DECLINED", "REVOKED", "MEMBERSHIP_ENDED", "TASK_CANCELLED",
            "LEGACY_INELIGIBLE", "TASK_COMPLETED", "TASK_REOPENED", "SESSION_COMPLETED", "TASK_BECAME_PARENT"})
    void historyAcceptsEveryEventType(String eventType) {
        insertHistory(eventType);
    }

    @Test
    void historyRejectsAnUnknownEventType() {
        assertRejected(() -> insertHistory("TASK_MOVED"), "ck_assignment_history_event_type");
    }

    // ---------------------------------------------------------------- recursive reads on PostgreSQL

    @Test
    void ancestorsAreNearestFirstAndBoundedOnPostgres() {
        long userId = insertUser("pg-th-ancestors@example.com");
        List<Long> chain = chain(userId, 70);

        assertThat(repository.findAncestorIds(chain.get(2), READ_STEPS)).containsExactly(chain.get(1), chain.get(0));
        assertThat(repository.findAncestorIds(chain.get(0), READ_STEPS)).isEmpty();
        assertThat(repository.findAncestorIds(chain.get(69), READ_STEPS)).hasSize(READ_STEPS);
    }

    @Test
    void subtreeHeightIgnoresDeletedChildrenOnPostgres() {
        long userId = insertUser("pg-th-height@example.com");
        long root = insertTask(userId, null);
        long child = insertTask(userId, root);
        insertTask(userId, child);
        long deleted = insertTask(userId, root);
        long belowDeleted = insertTask(userId, deleted);
        insertTask(userId, belowDeleted);
        jdbc.update("UPDATE tasks SET deleted_at = now() WHERE id = ?", deleted);

        assertThat(repository.findSubtreeHeight(root, READ_STEPS)).isEqualTo(2);
        assertThat(repository.findSubtreeHeight(-1L, READ_STEPS)).isNull();
    }

    @Test
    void childStatsOnPostgres() {
        long userId = insertUser("pg-th-stats@example.com");
        long parent = insertTask(userId, null);
        jdbc.update("UPDATE tasks SET status = 'COMPLETED' WHERE id = ?", insertTask(userId, parent));
        jdbc.update("UPDATE tasks SET status = 'CANCELLED' WHERE id = ?", insertTask(userId, parent));
        insertTask(userId, parent);
        jdbc.update("UPDATE tasks SET deleted_at = now() WHERE id = ?", insertTask(userId, parent));

        List<TaskRepository.ChildStats> stats = repository.childStats(List.of(parent));
        assertThat(stats).hasSize(1);
        assertThat(stats.get(0).getTotal()).isEqualTo(3L);
        assertThat(stats.get(0).getCompleted()).isEqualTo(1L);
        assertThat(stats.get(0).getCancelled()).isEqualTo(1L);
        assertThat(repository.countLiveChildren(parent)).isEqualTo(3L);
    }

    @Test
    void childStatsOfAnEmptyIdListIsEmptyOnPostgres() {
        long userId = insertUser("pg-th-stats-empty@example.com");
        insertTask(userId, insertTask(userId, null));

        assertThat(repository.childStats(List.of())).isEmpty();
    }

    @Test
    void recursiveReadsStopOnCyclicDataOnPostgres() {
        long userId = insertUser("pg-th-cycle@example.com");
        long a = insertTask(userId, null);
        long b = insertTask(userId, a);
        // The schema rejects only a self-parent; longer cycles (2, 3 or more tasks) are prevented by the service alone.
        jdbc.update("UPDATE tasks SET parent_task_id = ? WHERE id = ?", b, a);

        assertThat(repository.findAncestorIds(a, READ_STEPS)).hasSize(READ_STEPS);
        assertThat(repository.findSubtreeHeight(a, READ_STEPS)).isEqualTo(READ_STEPS);
    }

    // ---------------------------------------------------------------- helpers

    private List<Long> chain(long userId, int length) {
        List<Long> ids = new ArrayList<>();
        Long parent = null;
        for (int i = 0; i < length; i++) {
            parent = insertTask(userId, parent);
            ids.add(parent);
        }
        return ids;
    }

    private long insertTask(long ownerId, Long parentId) {
        Long id = jdbc.queryForObject("INSERT INTO tasks (owner_user_id, parent_task_id, title, description, priority, "
                + "category, estimated_duration_minutes) VALUES (?, ?, 'Hierarchy', '', 'MEDIUM', 'WORK', 30) "
                + "RETURNING id", Long.class, ownerId, parentId);
        assertThat(id).isNotNull();
        return id;
    }

    private void insertHistory(String eventType) {
        long userId = insertUser("pg-th-history-" + eventType.toLowerCase() + "@example.com");
        long taskId = insertTask(userId, null);
        Long assignmentId = jdbc.queryForObject("INSERT INTO task_assignments (task_id, assignee_user_id, "
                + "assigned_by_user_id) VALUES (?, ?, ?) RETURNING id", Long.class, taskId, userId, userId);
        jdbc.update("INSERT INTO assignment_history (assignment_id, seq, task_id, assignee_user_id, event_type, "
                + "occurred_at) VALUES (?, 1, ?, ?, ?, now())", assignmentId, taskId, userId, eventType);
    }

    private static void assertRejected(org.assertj.core.api.ThrowableAssert.ThrowingCallable statement,
                                       String violation) {
        assertThatThrownBy(statement)
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasMessageContaining(violation);
    }

    private long insertUser(String email) {
        Long id = jdbc.queryForObject(
                "INSERT INTO users (email, password_hash, full_name) VALUES (?, 'x', 'Pg') RETURNING id",
                Long.class, email);
        assertThat(id).isNotNull();
        return id;
    }
}
