package group16.webapp.modules.reminder;

import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.dto.AssignmentResponse;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.group.service.GroupService;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.modules.reminder.config.ReminderProperties;
import group16.webapp.modules.reminder.repository.ReminderCandidateQuery;
import group16.webapp.modules.reminder.repository.ReminderJobStateRepository;
import group16.webapp.modules.reminder.service.DeadlineReminderService;
import group16.webapp.modules.task.api.GroupTaskUpdateCommand;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.dto.TaskCreateRequest;
import group16.webapp.modules.task.dto.TaskResponse;
import group16.webapp.modules.task.dto.TaskStatusRequest;
import group16.webapp.modules.task.dto.TaskUpdateRequest;
import group16.webapp.modules.task.service.TaskService;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * WP-6b on PostgreSQL 16 through the real services (committed rows): one reminder per type, recipient, task or
 * assignment identity and deadline revision; exact boundaries; deadline revisions (change, A -> B -> A, remove and
 * re-add); the first-enablement cutoff and a restart; batch progress without starvation; a new assignee not
 * suppressed by the previous recipient; duplicate workers; rollback of one candidate; and both commit orders against
 * revoke, deadline update, completion and membership change. Time is a mutable test clock; deadlines are in 2030, so
 * the services' own "deadline in the future" checks pass.
 */
class DeadlineReminderPgTests extends PostgresContainerTest {

    private static final Instant NOW = Instant.parse("2030-01-01T12:00:00Z");
    private static final String REASON = "Plan changed after review";

    @Autowired private ReminderCandidateQuery candidateQuery;
    @Autowired private TaskApi taskApi;
    @Autowired private AssignmentApi assignmentApi;
    @Autowired private UserApi userApi;
    @Autowired private NotificationApi notificationApi;
    @Autowired private ReminderJobStateRepository stateRepository;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private TaskService taskService;
    @Autowired private AssignmentService assignmentService;
    @Autowired private GroupService groupService;
    @Autowired private JdbcTemplate jdbc;

    private final MutableClock clock = new MutableClock(NOW);
    private Fixture f;

    @BeforeEach
    void seed() {
        jdbc.update("DELETE FROM reminder_job_state");
        clock.set(NOW);
        f = new Fixture(jdbc).seed();
    }

    @AfterEach
    void cleanUp() {
        // Reminder tests create tasks with deadlines; remove every notification and task of the fixture users.
        f.cleanUp();
        jdbc.update("DELETE FROM reminder_job_state");
    }

    // ----------------------------------------------------------------------------------------- helpers

    private DeadlineReminderService service() {
        return service(100, 20, notificationApi);
    }

    private DeadlineReminderService service(int batchSize, int maxBatches, NotificationApi notifications) {
        return new DeadlineReminderService(candidateQuery, taskApi, assignmentApi, userApi, notifications,
                stateRepository, transactionManager,
                new ReminderProperties(true, Duration.ofMinutes(10), batchSize, maxBatches), clock);
    }

    private long personalTask(long owner, Instant deadline) {
        return taskService.createTask(owner, new TaskCreateRequest("Personal", null, deadline, TaskPriority.HIGH,
                TaskCategory.STUDY, 30)).id();
    }

    private TaskResponse updatePersonal(long owner, long taskId, Instant deadline, String title) {
        int version = jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, taskId);
        return taskService.updateTask(owner, taskId, new TaskUpdateRequest(title, null, deadline, TaskPriority.HIGH,
                TaskCategory.STUDY, 30, null, version));
    }

    /** A group task with a deadline, assigned to the user and accepted. */
    private AssignmentResponse acceptedGroupTask(long assignee, Instant deadline) {
        AssignmentResponse created = assignmentService.create(f.leader, new AssignmentCreateRequest(assignee,
                new AssignmentCreateRequest.NewGroupTask(f.groupId, "Group work", "", deadline, "HIGH", "PROJECT",
                        60), null));
        return assignmentService.accept(assignee, created.id(), created.task().taskVersion());
    }

    private void updateGroupDeadline(long taskId, Instant deadline) {
        int version = jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, taskId);
        assignmentApi.updateGroupTask(f.leader, f.groupId, taskId, new GroupTaskUpdateCommand(version,
                "Group work", "", deadline, TaskPriority.HIGH, TaskCategory.PROJECT, null, 60, List.of()));
    }

    private List<String> keys(long user, NotificationType type) {
        return jdbc.queryForList("SELECT event_key FROM notifications WHERE user_id = ? AND type = ? ORDER BY id",
                String.class, user, type.name());
    }

    private int remindersOf(long user) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM notifications WHERE user_id = ? "
                + "AND type IN ('DEADLINE_REMINDER', 'TASK_OVERDUE')", Integer.class, user);
    }

    private int revision(long taskId) {
        return jdbc.queryForObject("SELECT deadline_revision FROM tasks WHERE id = ?", Integer.class, taskId);
    }

    // --------------------------------------------------------------------------------- types and boundaries

    @Test
    void aPersonalTaskGetsOneUpcomingAndOneOverdueReminderForItsOwnerOnly() {
        long task = personalTask(f.other, NOW.plus(Duration.ofHours(2)));

        var first = service().runOnce();
        assertThat(first.sent()).isEqualTo(1);
        assertThat(keys(f.other, NotificationType.DEADLINE_REMINDER))
                .containsExactly("DEADLINE_REMINDER:TASK:" + task + ":r1");
        assertThat(jdbc.queryForMap("SELECT reference_type, reference_id FROM notifications WHERE user_id = ?",
                f.other)).containsEntry("reference_type", "TASK").containsEntry("reference_id", task);

        // Running again, even many times, never repeats it.
        assertThat(service().runOnce().sent()).isZero();
        assertThat(service().runOnce().sent()).isZero();

        clock.set(NOW.plus(Duration.ofHours(2)).plusSeconds(1));
        assertThat(service().runOnce().sent()).isEqualTo(1);
        assertThat(service().runOnce().sent()).isZero();
        assertThat(keys(f.other, NotificationType.TASK_OVERDUE)).containsExactly("TASK_OVERDUE:TASK:" + task + ":r1");
        assertThat(remindersOf(f.other)).isEqualTo(2);
        // Nobody else is told about a personal task.
        assertThat(remindersOf(f.leader) + remindersOf(f.member)).isZero();
    }

    @Test
    void exactNowSendsNeitherTypeAndTheWindowEndsInclusivelyAt24Hours() {
        Instant exact = NOW.plus(Duration.ofHours(1));
        long dueNow = personalTask(f.other, exact);
        long atEdge = personalTask(f.member, NOW.plus(Duration.ofHours(24)));
        long beyond = personalTask(f.leader, NOW.plus(Duration.ofHours(24)).plusSeconds(1));

        service().runOnce();
        assertThat(remindersOf(f.member)).as("now + 24h is upcoming").isEqualTo(1);
        assertThat(remindersOf(f.leader)).as("later than now + 24h is not").isZero();
        assertThat(remindersOf(f.other)).isEqualTo(1); // upcoming while the deadline is still ahead

        // At the exact instant of the deadline: neither a reminder nor an overdue notice.
        clock.set(exact);
        service().runOnce();
        assertThat(keys(f.other, NotificationType.TASK_OVERDUE)).isEmpty();
        assertThat(remindersOf(f.other)).as("no second reminder at the exact instant").isEqualTo(1);

        clock.set(exact.plusSeconds(1));
        service().runOnce();
        assertThat(keys(f.other, NotificationType.TASK_OVERDUE)).containsExactly("TASK_OVERDUE:TASK:" + dueNow + ":r1");
        assertThat(atEdge).isNotEqualTo(beyond);
    }

    @Test
    void completedCancelledDeletedAndDeadlineLessTasksAreNeverReminded() {
        long completed = personalTask(f.other, NOW.plus(Duration.ofHours(2)));
        long cancelled = personalTask(f.other, NOW.plus(Duration.ofHours(3)));
        long deleted = personalTask(f.other, NOW.plus(Duration.ofHours(4)));
        personalTask(f.other, null);
        jdbc.update("UPDATE tasks SET status = 'COMPLETED' WHERE id = ?", completed);
        jdbc.update("UPDATE tasks SET status = 'CANCELLED' WHERE id = ?", cancelled);
        jdbc.update("UPDATE tasks SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?", deleted);

        assertThat(service().runOnce().sent()).isZero();
        assertThat(remindersOf(f.other)).isZero();
    }

    @Test
    void aDeactivatedRecipientIsNotReminded() {
        personalTask(f.other, NOW.plus(Duration.ofHours(2)));
        jdbc.update("UPDATE users SET is_active = FALSE WHERE id = ?", f.other);
        assertThat(service().runOnce().sent()).isZero();
        assertThat(remindersOf(f.other)).isZero();
    }

    // ------------------------------------------------------------------------------------ deadline revision

    @Test
    void onlyARealDeadlineChangeStartsANewCycleIncludingABAAndRemoveReAdd() {
        Instant a = NOW.plus(Duration.ofHours(2));
        Instant b = NOW.plus(Duration.ofHours(5));
        long task = personalTask(f.other, a);
        assertThat(revision(task)).isEqualTo(1);
        service().runOnce();

        // Same deadline, other fields: the revision and the reminder are unchanged.
        updatePersonal(f.other, task, a, "Renamed");
        assertThat(revision(task)).isEqualTo(1);
        assertThat(service().runOnce().sent()).isZero();

        updatePersonal(f.other, task, b, "Renamed");          // A -> B
        assertThat(revision(task)).isEqualTo(2);
        assertThat(service().runOnce().sent()).isEqualTo(1);
        updatePersonal(f.other, task, a, "Renamed");          // B -> A: a new cycle at the last A
        assertThat(revision(task)).isEqualTo(3);
        assertThat(service().runOnce().sent()).isEqualTo(1);
        updatePersonal(f.other, task, null, "Renamed");       // remove
        assertThat(revision(task)).isEqualTo(4);
        assertThat(service().runOnce().sent()).isZero();
        updatePersonal(f.other, task, a, "Renamed");          // re-add the same value
        assertThat(revision(task)).isEqualTo(5);
        assertThat(service().runOnce().sent()).isEqualTo(1);

        assertThat(keys(f.other, NotificationType.DEADLINE_REMINDER)).containsExactly(
                "DEADLINE_REMINDER:TASK:" + task + ":r1", "DEADLINE_REMINDER:TASK:" + task + ":r2",
                "DEADLINE_REMINDER:TASK:" + task + ":r3", "DEADLINE_REMINDER:TASK:" + task + ":r5");
    }

    @Test
    void aGroupTaskDeadlineChangeStartsANewCycleForTheAssignee() {
        AssignmentResponse a = acceptedGroupTask(f.member, NOW.plus(Duration.ofHours(2)));
        long task = a.task().taskId();
        service().runOnce();
        updateGroupDeadline(task, NOW.plus(Duration.ofHours(6)));
        assertThat(revision(task)).isEqualTo(2);
        service().runOnce();

        assertThat(keys(f.member, NotificationType.DEADLINE_REMINDER)).containsExactly(
                "DEADLINE_REMINDER:TASK_ASSIGNMENT:" + a.id() + ":r1",
                "DEADLINE_REMINDER:TASK_ASSIGNMENT:" + a.id() + ":r2");
    }

    // ------------------------------------------------------------------------------------ group recipients

    @Test
    void aGroupReminderGoesToTheAcceptedAssigneeOnlyAndNotWhilePending() {
        AssignmentResponse pending = assignmentService.create(f.leader, new AssignmentCreateRequest(f.member,
                new AssignmentCreateRequest.NewGroupTask(f.groupId, "Pending", "", NOW.plus(Duration.ofHours(2)),
                        "HIGH", "PROJECT", 60), null));
        assertThat(service().runOnce().sent()).isZero();

        assignmentService.accept(f.member, pending.id(), pending.task().taskVersion());
        assertThat(service().runOnce().sent()).isEqualTo(1);
        assertThat(jdbc.queryForMap("SELECT reference_type, reference_id FROM notifications WHERE user_id = ? "
                + "AND type = 'DEADLINE_REMINDER'", f.member))
                .containsEntry("reference_type", "TASK_ASSIGNMENT").containsEntry("reference_id", pending.id());
        assertThat(remindersOf(f.leader) + remindersOf(f.other)).isZero();
    }

    @Test
    void aNewAssigneeIsNotSuppressedByThePreviousRecipientAndReassigningBackIsANewReminder() {
        AssignmentResponse first = acceptedGroupTask(f.member, NOW.plus(Duration.ofHours(2)));
        long task = first.task().taskId();
        service().runOnce();
        assertThat(remindersOf(f.member)).isEqualTo(1);

        // Revoked: nobody is eligible, so nothing is sent for it.
        assignmentService.revoke(f.leader, first.id(), REASON);
        assertThat(service().runOnce().sent()).isZero();

        // Same task, same deadline revision, another person: a reminder for the new assignment.
        AssignmentResponse second = assignmentService.create(f.leader, new AssignmentCreateRequest(f.other, null, task));
        assignmentService.accept(f.other, second.id(), second.task().taskVersion());
        assertThat(service().runOnce().sent()).isEqualTo(1);
        assertThat(keys(f.other, NotificationType.DEADLINE_REMINDER))
                .containsExactly("DEADLINE_REMINDER:TASK_ASSIGNMENT:" + second.id() + ":r1");
        assertThat(remindersOf(f.member)).as("the previous recipient is not told again").isEqualTo(1);

        // The first person assigned again is a new assignment, so a new reminder.
        assignmentService.revoke(f.leader, second.id(), REASON);
        AssignmentResponse third = assignmentService.create(f.leader, new AssignmentCreateRequest(f.member, null, task));
        assignmentService.accept(f.member, third.id(), third.task().taskVersion());
        assertThat(service().runOnce().sent()).isEqualTo(1);
        assertThat(remindersOf(f.member)).isEqualTo(2);
    }

    @Test
    void theGroupReminderReferenceResolvesOnlyThroughTheAssigneesOwnInbox() {
        AssignmentResponse a = acceptedGroupTask(f.member, NOW.plus(Duration.ofHours(2)));
        service().runOnce();
        long reference = jdbc.queryForObject("SELECT reference_id FROM notifications WHERE user_id = ? "
                + "AND type = 'DEADLINE_REMINDER'", Long.class, f.member);
        assertThat(reference).isEqualTo(a.id());

        // The recipient finds the assignment (and its task) in their own inbox; nobody else's inbox has it.
        assertThat(assignmentService.list(f.member, null, null)).extracting(AssignmentResponse::id).contains(reference);
        assertThat(assignmentService.list(f.other, null, null)).extracting(AssignmentResponse::id)
                .doesNotContain(reference);
        assertThat(assignmentService.list(f.leader, null, null)).extracting(AssignmentResponse::id)
                .doesNotContain(reference);

        // Once the assignee has left, the link is no longer available to them: the inbox does not return it.
        groupService.removeMember(f.member, f.groupId, f.member, null);
        assertThat(assignmentService.list(f.member, null, null)).extracting(AssignmentResponse::id)
                .doesNotContain(reference);
    }

    @Test
    void leavingTheGroupStopsTheReminder() {
        acceptedGroupTask(f.member, NOW.plus(Duration.ofHours(2)));
        groupService.removeMember(f.member, f.groupId, f.member, null);
        assertThat(service().runOnce().sent()).isZero();
        assertThat(remindersOf(f.member)).isZero();
    }

    // ----------------------------------------------------------------------- cutoff, restart, batches

    @Test
    void theFirstEnablementCutoffSkipsOlderOverdueDeadlinesAndARestartCatchesUpLaterOnes() {
        long old = personalTask(f.leader, NOW.minus(Duration.ofHours(5)));
        long soon = personalTask(f.other, NOW.plus(Duration.ofHours(1)));

        assertThat(service().runOnce().sent()).as("only the upcoming one").isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM reminder_job_state", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT enabled_at FROM reminder_job_state", java.sql.Timestamp.class)
                .toInstant()).isEqualTo(NOW);

        // The process was down for three hours: a new service instance (restart) runs at NOW + 3h.
        clock.set(NOW.plus(Duration.ofHours(3)));
        DeadlineReminderService restarted = service();
        assertThat(restarted.runOnce().sent()).as("the overdue deadline since the cutoff").isEqualTo(1);
        assertThat(keys(f.other, NotificationType.TASK_OVERDUE)).containsExactly("TASK_OVERDUE:TASK:" + soon + ":r1");
        assertThat(remindersOf(f.leader)).as("overdue before the cutoff stays silent").isZero();
        assertThat(old).isNotEqualTo(soon);
        // The cutoff is not moved by the restart.
        assertThat(jdbc.queryForObject("SELECT enabled_at FROM reminder_job_state", java.sql.Timestamp.class)
                .toInstant()).isEqualTo(NOW);
    }

    @Test
    void alreadyNotifiedAndIneligibleCandidatesNeverStarveLaterEligibleOnes() {
        // Earliest deadlines: three tasks already notified, three of a deactivated user (ineligible).
        long gone = f.insertUser("gone");
        for (int i = 1; i <= 3; i++) {
            personalTask(f.other, NOW.plus(Duration.ofMinutes(i)));
        }
        assertThat(service().runOnce().sent()).isEqualTo(3);
        for (int i = 4; i <= 6; i++) {
            personalTask(gone, NOW.plus(Duration.ofMinutes(i)));
        }
        jdbc.update("UPDATE users SET is_active = FALSE WHERE id = ?", gone);
        // Later deadlines: the ones that must still be reached, with a batch of two.
        long late1 = personalTask(f.member, NOW.plus(Duration.ofMinutes(10)));
        long late2 = personalTask(f.member, NOW.plus(Duration.ofMinutes(11)));
        long late3 = personalTask(f.leader, NOW.plus(Duration.ofMinutes(12)));

        var result = service(2, 20, notificationApi).runOnce();
        assertThat(result.sent()).isEqualTo(3);
        assertThat(keys(f.member, NotificationType.DEADLINE_REMINDER)).containsExactly(
                "DEADLINE_REMINDER:TASK:" + late1 + ":r1", "DEADLINE_REMINDER:TASK:" + late2 + ":r1");
        assertThat(keys(f.leader, NotificationType.DEADLINE_REMINDER)).containsExactly(
                "DEADLINE_REMINDER:TASK:" + late3 + ":r1");
        assertThat(remindersOf(gone)).isZero();
    }

    @Test
    void aRunIsBoundedByBatchesAndTheBacklogProgressesOnTheNextRun() {
        for (int i = 1; i <= 5; i++) {
            personalTask(f.other, NOW.plus(Duration.ofMinutes(i)));
        }
        // One batch of two per run.
        assertThat(service(2, 1, notificationApi).runOnce().sent()).isEqualTo(2);
        assertThat(service(2, 1, notificationApi).runOnce().sent()).isEqualTo(2);
        assertThat(service(2, 1, notificationApi).runOnce().sent()).isEqualTo(1);
        assertThat(service(2, 1, notificationApi).runOnce().sent()).isZero();
        assertThat(remindersOf(f.other)).isEqualTo(5);
    }

    // ------------------------------------------------------------------------------ workers and rollback

    @Test
    void twoWorkersRunningAtOnceWriteEachReminderExactlyOnce() throws Exception {
        for (int i = 1; i <= 6; i++) {
            personalTask(f.other, NOW.plus(Duration.ofMinutes(i)));
        }
        acceptedGroupTask(f.member, NOW.plus(Duration.ofHours(2)));

        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            List<Future<DeadlineReminderService.RunResult>> runs = new ArrayList<>();
            for (int w = 0; w < 2; w++) {
                runs.add(pool.submit(() -> {
                    start.await();
                    return service().runOnce();
                }));
            }
            start.countDown();
            int failed = 0;
            for (Future<DeadlineReminderService.RunResult> run : runs) {
                failed += run.get(30, TimeUnit.SECONDS).failed();
            }
            assertThat(failed).isZero();
        } finally {
            pool.shutdownNow();
        }
        assertThat(remindersOf(f.other)).isEqualTo(6);
        assertThat(remindersOf(f.member)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM (SELECT user_id, event_key FROM notifications "
                + "WHERE user_id IN (?, ?) GROUP BY 1, 2 HAVING COUNT(*) > 1) d", Integer.class, f.other, f.member))
                .isZero();
    }

    @Test
    void aFailingWriteRollsBackOnlyThatCandidateAndTheNextRunRetriesIt() {
        long bad = personalTask(f.other, NOW.plus(Duration.ofMinutes(1)));
        long good = personalTask(f.member, NOW.plus(Duration.ofMinutes(2)));
        NotificationApi failing = new NotificationApi() {
            @Override
            public void notify(Long recipientUserId, NotificationType type, String title, String content,
                               String referenceType, Long referenceId) {
                notificationApi.notify(recipientUserId, type, title, content, referenceType, referenceId);
            }

            @Override
            public void notifyEvent(Long recipientUserId, NotificationType type, String title, String content,
                                    String referenceType, Long referenceId, String eventKey) {
                if (recipientUserId.equals(f.other)) {
                    throw new IllegalStateException("boom");
                }
                notificationApi.notifyEvent(recipientUserId, type, title, content, referenceType, referenceId,
                        eventKey);
            }
        };

        var broken = service(100, 20, failing).runOnce();
        assertThat(broken.failed()).isEqualTo(1);
        assertThat(broken.sent()).isEqualTo(1);
        assertThat(remindersOf(f.other)).isZero();
        assertThat(keys(f.member, NotificationType.DEADLINE_REMINDER)).containsExactly(
                "DEADLINE_REMINDER:TASK:" + good + ":r1");

        assertThat(service().runOnce().sent()).isEqualTo(1);
        assertThat(keys(f.other, NotificationType.DEADLINE_REMINDER)).containsExactly(
                "DEADLINE_REMINDER:TASK:" + bad + ":r1");
    }

    // -------------------------------------------------------------------- both commit orders (race)

    @Test
    void aRevokeThatCommitsFirstSuppressesTheReminderAndOneThatWaitsForItDoesNot() throws Exception {
        // Reminder first (holds its locks): the revoke waits, then commits; the reminder was legitimate.
        AssignmentResponse a = acceptedGroupTask(f.member, NOW.plus(Duration.ofHours(2)));
        List<String> order = race(transactionManager, jdbc,
                () -> service().runOnce(),
                () -> assignmentService.revoke(f.leader, a.id(), REASON));
        assertThat(order).containsExactly("OK", "OK");
        assertThat(remindersOf(f.member)).isEqualTo(1);
        assertThat(f.assignmentStatus(a.id())).isEqualTo("REVOKED");

        // Revoke first (holds the assignment): the reminder waits, rechecks and writes nothing.
        AssignmentResponse b = acceptedGroupTask(f.other, NOW.plus(Duration.ofHours(3)));
        List<String> reverse = race(transactionManager, jdbc,
                () -> assignmentService.revoke(f.leader, b.id(), REASON),
                () -> service().runOnce());
        assertThat(reverse).containsExactly("OK", "OK");
        assertThat(remindersOf(f.other)).isZero();
    }

    @Test
    void aGroupDeadlineUpdateThatCommitsFirstIsSeenAndOneThatWaitsGivesTheOldRevisionFirst() throws Exception {
        // Update first: the reminder waits for the group lock and is written for the NEW revision only.
        AssignmentResponse a = acceptedGroupTask(f.member, NOW.plus(Duration.ofHours(2)));
        long task = a.task().taskId();
        List<String> order = race(transactionManager, jdbc,
                () -> updateGroupDeadline(task, NOW.plus(Duration.ofHours(4))),
                () -> service().runOnce());
        assertThat(order).containsExactly("OK", "OK");
        assertThat(keys(f.member, NotificationType.DEADLINE_REMINDER))
                .containsExactly("DEADLINE_REMINDER:TASK_ASSIGNMENT:" + a.id() + ":r2");

        // Update moves the deadline out of the window before the waiting reminder rechecks: nothing is written.
        AssignmentResponse b = acceptedGroupTask(f.other, NOW.plus(Duration.ofHours(2)));
        long task2 = b.task().taskId();
        List<String> out = race(transactionManager, jdbc,
                () -> updateGroupDeadline(task2, NOW.plus(Duration.ofDays(10))),
                () -> service().runOnce());
        assertThat(out).containsExactly("OK", "OK");
        assertThat(remindersOf(f.other)).isZero();

        // Reminder first: the old revision is written, then the update commits and the next run adds the new one.
        AssignmentResponse c = acceptedGroupTask(f.leader, NOW.plus(Duration.ofHours(2)));
        long task3 = c.task().taskId();
        List<String> reminderFirst = race(transactionManager, jdbc,
                () -> service().runOnce(),
                () -> updateGroupDeadline(task3, NOW.plus(Duration.ofHours(6))));
        assertThat(reminderFirst).containsExactly("OK", "OK");
        assertThat(service().runOnce().sent()).isEqualTo(1);
        assertThat(keys(f.leader, NotificationType.DEADLINE_REMINDER)).containsExactly(
                "DEADLINE_REMINDER:TASK_ASSIGNMENT:" + c.id() + ":r1",
                "DEADLINE_REMINDER:TASK_ASSIGNMENT:" + c.id() + ":r2");
    }

    @Test
    void aPersonalDeadlineUpdateAndTheReminderInEitherOrderNeverWriteAStaleRevision() throws Exception {
        long task = personalTask(f.other, NOW.plus(Duration.ofHours(2)));
        List<String> order = race(transactionManager, jdbc,
                () -> updatePersonal(f.other, task, NOW.plus(Duration.ofHours(7)), "Renamed"),
                () -> service().runOnce());
        assertThat(order).containsExactly("OK", "OK");
        assertThat(keys(f.other, NotificationType.DEADLINE_REMINDER))
                .containsExactly("DEADLINE_REMINDER:TASK:" + task + ":r2");

        long second = personalTask(f.member, NOW.plus(Duration.ofHours(2)));
        List<String> reverse = race(transactionManager, jdbc,
                () -> service().runOnce(),
                () -> updatePersonal(f.member, second, NOW.plus(Duration.ofHours(7)), "Renamed"));
        assertThat(reverse).containsExactly("OK", "OK");
        assertThat(service().runOnce().sent()).isEqualTo(1);
        assertThat(keys(f.member, NotificationType.DEADLINE_REMINDER)).containsExactly(
                "DEADLINE_REMINDER:TASK:" + second + ":r1", "DEADLINE_REMINDER:TASK:" + second + ":r2");
    }

    @Test
    void aCompletionOrAMembershipEndThatCommitsFirstSuppressesTheReminder() throws Exception {
        AssignmentResponse a = acceptedGroupTask(f.member, NOW.plus(Duration.ofHours(2)));
        List<String> completion = race(transactionManager, jdbc,
                () -> assignmentService.changeTaskStatus(f.member, a.id(),
                        new AssignmentTaskStatusRequest(TaskStatus.COMPLETED, a.task().taskVersion())),
                () -> service().runOnce());
        assertThat(completion).containsExactly("OK", "OK");
        assertThat(remindersOf(f.member)).isZero();

        AssignmentResponse b = acceptedGroupTask(f.other, NOW.plus(Duration.ofHours(3)));
        List<String> leaving = race(transactionManager, jdbc,
                () -> groupService.removeMember(f.other, f.groupId, f.other, null),
                () -> service().runOnce());
        assertThat(leaving).containsExactly("OK", "OK");
        assertThat(remindersOf(f.other)).isZero();
        assertThat(f.assignmentStatus(b.id())).isEqualTo("REVOKED");
    }

    @Test
    void aPersonalCompletionThatCommitsFirstSuppressesTheReminder() throws Exception {
        long task = personalTask(f.other, NOW.plus(Duration.ofHours(2)));
        int version = jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, task);
        List<String> order = race(transactionManager, jdbc,
                () -> taskService.changeStatus(f.other, task, new TaskStatusRequest(TaskStatus.COMPLETED, version)),
                () -> service().runOnce());
        assertThat(order).containsExactly("OK", "OK");
        assertThat(remindersOf(f.other)).isZero();
    }

    // ---------------------------------------------------------------------------------------- clock

    /** A settable UTC clock, so a restart or a later run only needs a new instant. */
    private static final class MutableClock extends Clock {
        private volatile Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void set(Instant now) {
            this.now = now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
