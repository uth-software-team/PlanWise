package group16.webapp.modules.group;

import static group16.webapp.support.PgLockCoordinator.outcome;
import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.modules.group.dto.GroupTaskDetailResponse;
import group16.webapp.modules.group.dto.GroupTaskUpdateRequest;
import group16.webapp.modules.group.service.GroupService;
import group16.webapp.modules.group.service.GroupTaskUpdateService;
import group16.webapp.modules.task.api.ReferenceLink;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Instant;
import java.util.List;

/**
 * WP-5 milestone A on PostgreSQL 16: the Leader's versioned Group Task update against Accept and Reassign in both
 * commit orders, retries, no-op edits, stale versions, former recipients, permissions, and the effect on the
 * recipient's schedule (conflict recorded, session untouched, budget preserved). Fixture: a LEADER, the assignee
 * {@code member} (ACCEPTED, budget 120) and a bystander {@code other}.
 */
class GroupTaskUpdatePgTests extends PostgresContainerTest {

    @Autowired private GroupTaskUpdateService updateService;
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

    private GroupTaskUpdateRequest request(int version, String title, int estimate) {
        GroupTaskUpdateRequest r = new GroupTaskUpdateRequest();
        r.setTaskVersion(version);
        r.setTitle(title);
        r.setDescription("");
        r.setDeadline(null);
        r.setPriority(TaskPriority.HIGH);
        r.setCategory(TaskCategory.PROJECT);
        r.setEstimatedDurationMinutes(estimate);
        r.setReferenceLinks(List.of());
        return r;
    }

    private GroupTaskDetailResponse update(long caller, long task, GroupTaskUpdateRequest request) {
        return updateService.update(caller, f.groupId, task, request);
    }

    private int taskVersion(long task) {
        return jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, task);
    }

    private int notifications(long user, String type) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM notifications WHERE user_id = ? AND type = ?",
                Integer.class, user, type);
    }

    /** A 60-minute task with a PENDING assignment for {@code other}. Returns {task, assignment}. */
    private long[] pendingTask() {
        long task = f.groupTask("Slides", 60);
        return new long[] {task, f.assignment(task, f.other, "PENDING", 60)};
    }

    // ------------------------------------------------------------------------------------ Update versus Accept

    @Test
    void updateCommitsFirst_theAcceptOfTheOldVersionIsStaleAndTheAssignmentStaysPending() throws Exception {
        long[] t = pendingTask();

        List<String> results = race(transactionManager, jdbc,
                () -> update(f.leader, t[0], request(0, "Slides v2", 60)),
                () -> assignmentService.accept(f.other, t[1], 0));

        assertThat(results).containsExactly("OK", ErrorCode.STALE_VERSION.name());
        assertThat(f.assignmentStatus(t[1])).isEqualTo("PENDING");
        assertThat(f.historyCount(t[1], "ACCEPTED")).isZero();
        assertThat(taskVersion(t[0])).isEqualTo(1);
        assertThat(notifications(f.other, "TASK_UPDATED")).isEqualTo(1);
    }

    @Test
    void acceptCommitsFirst_theUpdateKeepsTheAcceptedAssignment() throws Exception {
        long[] t = pendingTask();

        List<String> results = race(transactionManager, jdbc,
                () -> assignmentService.accept(f.other, t[1], 0),
                () -> update(f.leader, t[0], request(0, "Slides v2", 60)));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.assignmentStatus(t[1])).isEqualTo("ACCEPTED");
        assertThat(taskVersion(t[0])).isEqualTo(1);
        assertThat(notifications(f.other, "TASK_UPDATED")).isEqualTo(1);
    }

    @Test
    void anAcceptedAssignmentStaysAcceptedAfterAnOrdinaryEdit() {
        update(f.leader, f.taskId, request(0, "Report v2", 120));

        assertThat(f.assignmentStatus(f.assignmentId)).isEqualTo("ACCEPTED");
        assertThat(f.historyCount(f.assignmentId, "ACCEPTED")).isZero(); // fixture rows carry no history
        assertThat(notifications(f.member, "TASK_UPDATED")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM task_assignments WHERE task_id = ?", Integer.class,
                f.taskId)).as("the task identity and its assignment are untouched").isEqualTo(1);
    }

    // ---------------------------------------------------------------------------------- Update versus Completion

    /**
     * Completion takes group SHARE, the assignment, then (owner, proposal, sessions, task); the update takes group
     * FOR UPDATE, the assignment, the owner lock and the task. The two are serialized by the group lock, so neither
     * order can deadlock.
     */
    @Test
    void completionCommitsFirst_theUpdateOfAnEndedTaskIsAConflict() throws Exception {
        List<String> results = race(transactionManager, jdbc,
                () -> assignmentService.changeTaskStatus(f.member, f.assignmentId,
                        new AssignmentTaskStatusRequest(TaskStatus.COMPLETED, 0)),
                () -> update(f.leader, f.taskId, request(0, "Report v2", 120)));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(jdbc.queryForObject("SELECT title FROM tasks WHERE id = ?", String.class, f.taskId))
                .isEqualTo("Report");
    }

    @Test
    void updateCommitsFirst_theCompletionOfTheOldVersionIsStale() throws Exception {
        List<String> results = race(transactionManager, jdbc,
                () -> update(f.leader, f.taskId, request(0, "Report v2", 120)),
                () -> assignmentService.changeTaskStatus(f.member, f.assignmentId,
                        new AssignmentTaskStatusRequest(TaskStatus.COMPLETED, 0)));

        assertThat(results).containsExactly("OK", ErrorCode.STALE_VERSION.name());
        assertThat(jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, f.taskId))
                .isEqualTo("TODO");
    }

    // ----------------------------------------------------------------------------------- Update versus Reassign

    @Test
    void reassignCommitsFirst_theUpdateNotifiesTheNewRecipientOnce() throws Exception {
        long task = f.groupTask("Poster", 60);

        List<String> results = race(transactionManager, jdbc,
                () -> assignmentService.create(f.leader, new AssignmentCreateRequest(f.other, null, task)),
                () -> update(f.leader, task, request(0, "Poster v2", 60)));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(notifications(f.other, "TASK_UPDATED")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT status FROM task_assignments WHERE task_id = ?", String.class, task))
                .isEqualTo("PENDING");
    }

    @Test
    void updateCommitsFirst_theReassignSeesTheNewVersionAndNobodyWasNotified() throws Exception {
        long task = f.groupTask("Poster", 60);

        List<String> results = race(transactionManager, jdbc,
                () -> update(f.leader, task, request(0, "Poster v2", 60)),
                () -> assignmentService.create(f.leader, new AssignmentCreateRequest(f.other, null, task)));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(notifications(f.other, "TASK_UPDATED")).isZero();
        assertThat(taskVersion(task)).isEqualTo(1);
    }

    // ------------------------------------------------------------------ retries, no-ops, stale, former recipient

    @Test
    void aRetryOfTheSameRequestIsStaleAndNeverNotifiesTwice() {
        update(f.leader, f.taskId, request(0, "Report v2", 120));

        assertThat(outcome(() -> update(f.leader, f.taskId, request(0, "Report v2", 120))))
                .isEqualTo(ErrorCode.STALE_VERSION.name());
        assertThat(taskVersion(f.taskId)).isEqualTo(1);
        assertThat(notifications(f.member, "TASK_UPDATED")).isEqualTo(1);
    }

    @Test
    void anUnchangedEditIsANoOpWithoutANewVersionOrANotification() {
        update(f.leader, f.taskId, request(0, "Report v2", 120));
        GroupTaskDetailResponse again = update(f.leader, f.taskId, request(1, "Report v2", 120));

        assertThat(again.taskVersion()).isEqualTo(1);
        assertThat(taskVersion(f.taskId)).isEqualTo(1);
        assertThat(notifications(f.member, "TASK_UPDATED")).isEqualTo(1);
    }

    @Test
    void aFormerRecipientIsNeverNotified() {
        groupService.removeMember(f.leader, f.groupId, f.member, null);
        assertThat(f.assignmentStatus(f.assignmentId)).isEqualTo("REVOKED");

        update(f.leader, f.taskId, request(0, "Report v2", 120));

        assertThat(notifications(f.member, "TASK_UPDATED")).isZero();
        assertThat(f.historyCount(f.assignmentId, "MEMBERSHIP_ENDED")).isEqualTo(1);
    }

    @Test
    void onlyTheCurrentLeaderOfTheUrlGroupMayUpdateItsTask() {
        assertThat(outcome(() -> update(f.member, f.taskId, request(0, "x", 120))))
                .isEqualTo(ErrorCode.FORBIDDEN.name());
        assertThat(outcome(() -> update(f.other, f.taskId, request(0, "x", 120))))
                .isEqualTo(ErrorCode.FORBIDDEN.name());
        long personal = jdbc.queryForObject("INSERT INTO tasks (owner_user_id, title, description, priority, "
                + "category, estimated_duration_minutes) VALUES (?, 'P', '', 'LOW', 'STUDY', 30) RETURNING id",
                Long.class, f.leader);
        assertThat(outcome(() -> update(f.leader, personal, request(0, "x", 30))))
                .isEqualTo(ErrorCode.RESOURCE_NOT_FOUND.name());
        assertThat(outcome(() -> update(f.leader, 987654321L, request(0, "x", 30))))
                .isEqualTo(ErrorCode.RESOURCE_NOT_FOUND.name());
        assertThat(taskVersion(f.taskId)).isZero();
    }

    @Test
    void aCompletedTaskCannotBeEdited() {
        jdbc.update("UPDATE tasks SET status = 'COMPLETED' WHERE id = ?", f.taskId);

        assertThat(outcome(() -> update(f.leader, f.taskId, request(0, "x", 120))))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
    }

    @Test
    void linksKeepTheirOrderAndAnEditOfOnlyTheLinksStillBumpsTheVersion() {
        GroupTaskUpdateRequest withLinks = request(0, "Report", 120);
        withLinks.setTitle("Report");
        withLinks.setReferenceLinks(List.of(new ReferenceLink("https://b.example.com/two", "Second"),
                new ReferenceLink("http://a.example.com/one", null)));
        // The stored title is "Report", so only the links differ.
        GroupTaskDetailResponse first = update(f.leader, f.taskId, withLinks);

        assertThat(first.taskVersion()).isEqualTo(1);
        assertThat(first.referenceLinks()).extracting(ReferenceLink::url)
                .containsExactly("https://b.example.com/two", "http://a.example.com/one");
        assertThat(notifications(f.member, "TASK_UPDATED")).isEqualTo(1);

        GroupTaskUpdateRequest reordered = request(1, "Report", 120);
        reordered.setReferenceLinks(List.of(new ReferenceLink("http://a.example.com/one", null),
                new ReferenceLink("https://b.example.com/two", "Second")));
        GroupTaskDetailResponse second = update(f.leader, f.taskId, reordered);

        assertThat(second.taskVersion()).isEqualTo(2);
        assertThat(second.referenceLinks()).extracting(ReferenceLink::url)
                .containsExactly("http://a.example.com/one", "https://b.example.com/two");
        assertThat(notifications(f.member, "TASK_UPDATED")).isEqualTo(2);
    }

    @Test
    void anInvalidEditRollsBackEverything() {
        GroupTaskUpdateRequest bad = request(0, "Renamed", 120);
        bad.setReferenceLinks(List.of(new ReferenceLink("https://ok.example.com", null),
                new ReferenceLink("ftp://nope.example.com", null)));

        assertThat(outcome(() -> update(f.leader, f.taskId, bad))).isEqualTo(ErrorCode.INVALID_INPUT.name());
        assertThat(taskVersion(f.taskId)).isZero();
        assertThat(jdbc.queryForObject("SELECT title FROM tasks WHERE id = ?", String.class, f.taskId))
                .isEqualTo("Report");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM task_reference_links WHERE task_id = ?",
                Integer.class, f.taskId)).isZero();
        assertThat(notifications(f.member, "TASK_UPDATED")).isZero();
    }

    // ------------------------------------------------------------------------------- the recipient's schedule

    private long confirmedSession(long task, Long assignment, Instant start, Instant end) {
        long proposal = f.proposal(f.member, "CONFIRMED");
        return f.session(proposal, task, f.member, assignment, start, end, "CONFIRMED");
    }

    private List<String> activeConflicts() {
        return jdbc.queryForList("SELECT reason_code FROM schedule_conflicts WHERE owner_user_id = ? "
                + "AND status = 'ACTIVE' ORDER BY reason_code", String.class, f.member);
    }

    @Test
    void anEarlierDeadlineRecordsAConflictWithoutMovingTheSessionAndClearingItResolvesIt() {
        long session = confirmedSession(f.taskId, f.assignmentId, Fixture.tomorrowAt(10), Fixture.tomorrowAt(11));
        GroupTaskUpdateRequest early = request(0, "Report", 120);
        early.setDeadline(Fixture.tomorrowAt(10).plusSeconds(1800));

        update(f.leader, f.taskId, early);

        assertThat(activeConflicts()).containsExactly("DEADLINE_EXCEEDED");
        assertThat(f.sessionStatus(session)).isEqualTo("CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE id = ?",
                java.sql.Timestamp.class, session).toInstant()).isEqualTo(Fixture.tomorrowAt(10));
        assertThat(notifications(f.member, "SCHEDULE_CONFLICT")).isEqualTo(1);

        // The same deadline again is a no-op; a later deadline resolves the conflict and notifies nobody.
        GroupTaskUpdateRequest cleared = request(1, "Report", 120);
        update(f.leader, f.taskId, cleared);

        assertThat(activeConflicts()).isEmpty();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_conflicts WHERE status = 'RESOLVED' "
                + "AND owner_user_id = ?", Integer.class, f.member)).isEqualTo(1);
        assertThat(notifications(f.member, "SCHEDULE_CONFLICT")).isEqualTo(1);
    }

    @Test
    void aDeadlineExactlyAtTheSessionEndIsValidAndOneSecondBeforeIsNot() {
        confirmedSession(f.taskId, f.assignmentId, Fixture.tomorrowAt(10), Fixture.tomorrowAt(11));
        GroupTaskUpdateRequest atEnd = request(0, "Report", 120);
        atEnd.setDeadline(Fixture.tomorrowAt(11));
        update(f.leader, f.taskId, atEnd);
        assertThat(activeConflicts()).isEmpty();

        GroupTaskUpdateRequest before = request(1, "Report", 120);
        before.setDeadline(Fixture.tomorrowAt(11).minusSeconds(1));
        update(f.leader, f.taskId, before);
        assertThat(activeConflicts()).containsExactly("DEADLINE_EXCEEDED");
    }

    @Test
    void aReducedEstimateKeepsTheAssignmentBudgetAndCreatesNoDurationConflict() {
        // Budget 120, one CONFIRMED session of 60 minutes: the budget, not the estimate, is the limit.
        confirmedSession(f.taskId, f.assignmentId, Fixture.tomorrowAt(10), Fixture.tomorrowAt(11));

        update(f.leader, f.taskId, request(0, "Report", 30));

        assertThat(jdbc.queryForObject("SELECT budget_minutes FROM task_assignments WHERE id = ?", Integer.class,
                f.assignmentId)).isEqualTo(120);
        assertThat(activeConflicts()).isEmpty();
    }

    @Test
    void aReducedEstimateOfALegacyAssignmentWithoutBudgetFlagsTheSessionsOverTheNewEstimate() {
        long task = f.groupTask("Legacy", 120);
        long assignment = f.assignment(task, f.member, "ACCEPTED", null);
        long first = confirmedSession(task, assignment, Fixture.tomorrowAt(12), Fixture.tomorrowAt(13));
        long second = confirmedSession(task, assignment, Fixture.tomorrowAt(14), Fixture.tomorrowAt(15));

        update(f.leader, task, request(0, "Legacy", 60));

        assertThat(jdbc.queryForList("SELECT session_id FROM schedule_conflicts WHERE owner_user_id = ? "
                + "AND status = 'ACTIVE' AND reason_code = 'DURATION_EXCEEDED'", Long.class, f.member))
                .containsExactly(second);
        assertThat(f.sessionStatus(first)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(second)).isEqualTo("CONFIRMED");
    }

    @Test
    void aCompletedSessionIsNeverFlagged() {
        long task = f.groupTask("Done", 120);
        long assignment = f.assignment(task, f.member, "ACCEPTED", null);
        long proposal = f.proposal(f.member, "CONFIRMED");
        f.session(proposal, task, f.member, assignment, Fixture.tomorrowAt(12), Fixture.tomorrowAt(13), "COMPLETED");
        jdbc.update("UPDATE schedule_sessions SET completed_at = ? WHERE task_id = ?",
                java.sql.Timestamp.from(Fixture.tomorrowAt(12)), task);

        update(f.leader, task, request(0, "Done", 30));

        assertThat(activeConflicts()).isEmpty();
    }
}
