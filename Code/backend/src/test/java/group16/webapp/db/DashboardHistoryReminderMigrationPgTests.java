package group16.webapp.db;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;

/** V20 on PostgreSQL 16: the new columns, constraint, indexes and the job-state table. */
class DashboardHistoryReminderMigrationPgTests extends PostgresContainerTest {

    @Autowired private JdbcTemplate jdbc;

    private Fixture f;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed();
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
        jdbc.update("DELETE FROM reminder_job_state");
    }

    @Test
    void newColumnsDefaultsAndIndexesExist() {
        assertThat(jdbc.queryForObject("SELECT column_default FROM information_schema.columns "
                + "WHERE table_name = 'tasks' AND column_name = 'deadline_revision'", String.class)).isEqualTo("0");
        assertThat(jdbc.queryForObject("SELECT is_nullable FROM information_schema.columns "
                + "WHERE table_name = 'tasks' AND column_name = 'deadline_revision'", String.class)).isEqualTo("NO");
        for (String column : List.of("task_title", "group_name")) {
            assertThat(jdbc.queryForObject("SELECT is_nullable FROM information_schema.columns "
                    + "WHERE table_name = 'assignment_history' AND column_name = ?", String.class, column))
                    .as(column).isEqualTo("YES");
        }
        List<String> indexes = jdbc.queryForList("SELECT indexname FROM pg_indexes WHERE indexname IN "
                + "('idx_tasks_open_deadline', 'idx_assignment_history_assignee_time', "
                + "'idx_assignment_history_group_time')", String.class);
        assertThat(indexes).containsExactlyInAnyOrder("idx_tasks_open_deadline", "idx_assignment_history_assignee_time",
                "idx_assignment_history_group_time");
        // The reminder scan is a partial index over open, undeleted tasks that have a deadline.
        assertThat(jdbc.queryForObject("SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_tasks_open_deadline'",
                String.class)).contains("deleted_at IS NULL").contains("deadline IS NOT NULL");
    }

    @Test
    void theRevisionCannotBeNegativeAndTheJobStateHasOneRowPerJob() {
        assertThatThrownBy(() -> jdbc.update("UPDATE tasks SET deadline_revision = -1 WHERE id = ?", f.taskId))
                .isInstanceOf(DataIntegrityViolationException.class);
        jdbc.update("INSERT INTO reminder_job_state (job_name, enabled_at) VALUES ('j', CURRENT_TIMESTAMP)");
        assertThatThrownBy(() -> jdbc.update(
                "INSERT INTO reminder_job_state (job_name, enabled_at) VALUES ('j', CURRENT_TIMESTAMP)"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(jdbc.update("INSERT INTO reminder_job_state (job_name, enabled_at) VALUES ('j', CURRENT_TIMESTAMP) "
                + "ON CONFLICT DO NOTHING")).isZero();
    }
}
