package group16.webapp.modules.schedule;

import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.availability.service.AvailabilityService;
import group16.webapp.modules.schedule.dto.GenerateScheduleRequest;
import group16.webapp.modules.schedule.service.ScheduleService;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.dto.TaskCreateRequest;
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
import java.time.temporal.ChronoUnit;
import java.util.List;

/**
 * Generate takes the owner schedule lock first (task hierarchy F1, PR-T05), so it is serialized with every writer of
 * the owner's scheduling inputs. Before, a Generate running next to a child create or a delete could leave a PROPOSED
 * draft holding a parent or a deleted task (Confirm then rejected it with HC-08). Each race holds the first
 * operation's transaction open, checks that the second one really waits on a lock, then commits the first; both
 * commit orders must end with no active draft session for the parent or the deleted task.
 */
class GenerateOwnerLockPgTests extends PostgresContainerTest {

    @Autowired private ScheduleService scheduleService;
    @Autowired private AvailabilityService availabilityService;
    @Autowired private TaskService taskService;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;
    private long user;
    private long task;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc);
        user = f.insertUser("generate");
        f.availableAllWeek(user);
        task = jdbc.queryForObject("INSERT INTO tasks (owner_user_id, title, description, priority, category, "
                + "estimated_duration_minutes) VALUES (?, 'Task', '', 'HIGH', 'WORK', 60) RETURNING id", Long.class,
                user);
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    // ------------------------------------------------------------------------------------- child create (Q5)

    @Test
    void childCreateFirst_theWaitingGenerateNeverSchedulesTheNewParent() throws Exception {
        long[] child = new long[1];

        List<String> results = race(transactionManager, jdbc,
                () -> child[0] = createChild(task),
                this::generate);

        assertThat(results).containsExactly("OK", "OK");
        assertThat(draftTaskIds()).doesNotContain(task).contains(child[0]);
    }

    @Test
    void generateFirst_theWaitingChildCreateCancelsTheDraftHoldingTheParent() throws Exception {
        List<String> results = race(transactionManager, jdbc,
                this::generate,
                () -> createChild(task));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(draftTaskIds()).as("no active draft holds the parent").doesNotContain(task);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM schedule_proposals WHERE user_id = ? "
                + "AND status = 'CANCELLED' AND cancel_reason = 'TASK_BECAME_PARENT'", Integer.class, user))
                .isEqualTo(1);
    }

    // ---------------------------------------------------------------------------------------- task delete

    @Test
    void deleteFirst_theWaitingGenerateNeverSchedulesTheDeletedTask() throws Exception {
        long other = jdbc.queryForObject("INSERT INTO tasks (owner_user_id, title, description, priority, category, "
                + "estimated_duration_minutes) VALUES (?, 'Other', '', 'HIGH', 'WORK', 60) RETURNING id", Long.class,
                user);

        List<String> results = race(transactionManager, jdbc,
                () -> taskService.deleteTask(user, task),
                this::generate);

        assertThat(results).containsExactly("OK", "OK");
        assertThat(draftTaskIds()).as("the draft was generated, without the deleted task")
                .doesNotContain(task).contains(other);
    }

    @Test
    void generateFirst_theWaitingDeleteCancelsTheDraftHoldingTheTask() throws Exception {
        List<String> results = race(transactionManager, jdbc,
                this::generate,
                () -> taskService.deleteTask(user, task));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(draftTaskIds()).doesNotContain(task);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM schedule_proposals WHERE user_id = ? "
                + "AND status = 'CANCELLED' AND cancel_reason = 'TASK_DELETED'", Integer.class, user))
                .as("the delete cancelled the draft Generate created with the task").isEqualTo(1);
    }

    // ------------------------------------------------------------------------------------- availability

    @Test
    void deletingTheLastRuleFirst_theWaitingGenerateIsNoAvailability_andKeepsTheOldDraft() throws Exception {
        long single = f.insertUser("single-rule");
        long rule = jdbc.queryForObject("INSERT INTO availability_rules (user_id, day_of_week, start_time, end_time) "
                + "VALUES (?, 1, TIME '08:00', TIME '12:00') RETURNING id", Long.class, single);
        long oldDraft = f.proposal(single, "PROPOSED");

        // The availability check runs after the owner lock (review T05): it sees the committed delete.
        List<String> results = race(transactionManager, jdbc,
                () -> availabilityService.deleteRule(single, rule),
                () -> generate(single));

        assertThat(results).containsExactly("OK", ErrorCode.NO_AVAILABILITY_RULE.name());
        assertThat(f.proposalStatus(oldDraft)).as("not superseded by an empty draft").isEqualTo("PROPOSED");
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private void generate() {
        generate(user);
    }

    private void generate(long owner) {
        Instant start = Instant.now().plus(1, ChronoUnit.DAYS).truncatedTo(ChronoUnit.DAYS);
        scheduleService.generateProposal(owner, new GenerateScheduleRequest(start, start.plus(7, ChronoUnit.DAYS),
                null));
    }

    private long createChild(long parentId) {
        return taskService.createTask(user, new TaskCreateRequest("Child", null, null, TaskPriority.MEDIUM,
                TaskCategory.WORK, 30, parentId)).id();
    }

    /** Task ids of the PROPOSED sessions of the owner's active (PROPOSED) draft. */
    private List<Long> draftTaskIds() {
        return jdbc.queryForList("SELECT s.task_id FROM schedule_sessions s JOIN schedule_proposals p "
                + "ON p.id = s.proposal_id WHERE p.user_id = ? AND p.status = 'PROPOSED' AND s.status = 'PROPOSED'",
                Long.class, user);
    }
}
