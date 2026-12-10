package group16.webapp.modules.assignment;

import static group16.webapp.support.PgLockCoordinator.outcome;
import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.dto.AssignmentReopenRequest;
import group16.webapp.modules.assignment.dto.AssignmentResponse;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.modules.group.service.GroupService;
import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.schedule.service.ScheduleService;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * WP-4 on PostgreSQL 16 through the real services (committed rows): complete/reopen/cancel, revoke and reassign,
 * leave/removal and rejoin, history persistence (the AC-17 data, not the later History UI), notification identity
 * and the scheduling budget. Every assertion reads the database, so what is checked is what was committed.
 */
class AssignmentLifecycleCommandsPgTests extends PostgresContainerTest {

    private static final String REASON = "Plan changed after review";

    @Autowired private AssignmentService assignmentService;
    @Autowired private GroupService groupService;
    @Autowired private ScheduleService scheduleService;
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

    // ---------------------------------------------------------------------------------------- helpers

    /** A service-created ACCEPTED assignment on a fresh 120-minute task, so the history starts at CREATED. */
    private AssignmentResponse acceptedByService(long assignee) {
        AssignmentResponse created = assignmentService.create(f.leader, new AssignmentCreateRequest(assignee,
                new AssignmentCreateRequest.NewGroupTask(f.groupId, "Service task", "", null, "HIGH", "PROJECT", 120),
                null));
        return assignmentService.accept(assignee, created.id(), created.task().taskVersion());
    }

    private AssignmentTaskStatusRequest status(TaskStatus status, int version) {
        return new AssignmentTaskStatusRequest(status, version);
    }

    private int taskVersion(long taskId) {
        return jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, taskId);
    }

    private String taskStatus(long taskId) {
        return jdbc.queryForObject("SELECT status FROM tasks WHERE id = ?", String.class, taskId);
    }

    private List<String> historyEvents(long assignmentId) {
        return jdbc.queryForList("SELECT event_type FROM assignment_history WHERE assignment_id = ? ORDER BY seq",
                String.class, assignmentId);
    }

    private List<Map<String, Object>> notifications(long userId, String type) {
        return jdbc.queryForList("SELECT * FROM notifications WHERE user_id = ? AND type = ? ORDER BY id", userId, type);
    }

    private long completedSession(long assignmentId, long task, long owner, int minutes) {
        long proposal = f.proposal(owner, "CONFIRMED");
        Instant start = Instant.now().minus(Duration.ofHours(5));
        return f.session(proposal, task, owner, assignmentId, start, start.plus(Duration.ofMinutes(minutes)),
                "COMPLETED");
    }

    // ------------------------------------------------------------- complete / reopen cycles, history, events

    @Test
    void completeAndReopenCyclesStayDistinctWhileRetriesAreIgnored() {
        AssignmentResponse a = acceptedByService(f.member);
        long id = a.id();
        long task = a.task().taskId();

        assignmentService.changeTaskStatus(f.member, id, status(TaskStatus.COMPLETED, 0));
        assignmentService.reopen(f.leader, id, new AssignmentReopenRequest(REASON, 1));
        assignmentService.changeTaskStatus(f.member, id, status(TaskStatus.COMPLETED, 2));

        // Retries of the transitions that already happened change nothing and emit nothing.
        assertThat(outcome(() -> assignmentService.changeTaskStatus(f.member, id, status(TaskStatus.COMPLETED, 2))))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        // The task is COMPLETED again at version 3: the old reopen is stale, and nothing is written.
        assertThat(outcome(() -> assignmentService.reopen(f.leader, id, new AssignmentReopenRequest(REASON, 1))))
                .isEqualTo(ErrorCode.STALE_VERSION.name());

        assertThat(taskStatus(task)).isEqualTo("COMPLETED");
        assertThat(taskVersion(task)).isEqualTo(3);
        assertThat(assignmentStatusOf(id)).as("the assignment stays ACCEPTED as evidence").isEqualTo("ACCEPTED");

        // AC-17 persistence: one history row per transition, in order, with actor, task states and reason.
        assertThat(historyEvents(id)).containsExactly("CREATED", "ACCEPTED", "TASK_COMPLETED", "TASK_REOPENED",
                "TASK_COMPLETED");
        Map<String, Object> reopened = jdbc.queryForMap("SELECT * FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'TASK_REOPENED'", id);
        assertThat(reopened).containsEntry("actor_user_id", f.leader).containsEntry("reason_text", REASON)
                .containsEntry("task_status_before", "COMPLETED").containsEntry("task_status_after", "TODO")
                .containsEntry("assignee_user_id", f.member).containsEntry("source", "LIVE");

        // Two legitimate completions are two notifications to the Leader; the reopen is one to the assignee.
        List<Map<String, Object>> completed = notifications(f.leader, "TASK_COMPLETED");
        assertThat(completed).hasSize(2);
        assertThat(completed).extracting(n -> n.get("event_key")).doesNotHaveDuplicates();
        assertThat(completed).allSatisfy(n -> {
            assertThat(n.get("reference_type")).isEqualTo("TASK_ASSIGNMENT");
            assertThat(n.get("reference_id")).isEqualTo(id);
        });
        assertThat(notifications(f.member, "TASK_REOPENED")).hasSize(1);
        // Reasons never reach a notification.
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM notifications WHERE content LIKE ? OR title LIKE ?",
                Integer.class, "%" + REASON + "%", "%" + REASON + "%")).isZero();
    }

    private String assignmentStatusOf(long id) {
        return f.assignmentStatus(id);
    }

    @Test
    void onlyTheCurrentLeaderReopensAndOnlyWithANonblankReason() {
        AssignmentResponse a = acceptedByService(f.member);
        assignmentService.changeTaskStatus(f.member, a.id(), status(TaskStatus.COMPLETED, 0));

        assertThat(outcome(() -> assignmentService.reopen(f.member, a.id(), new AssignmentReopenRequest(REASON, 1))))
                .isEqualTo(ErrorCode.FORBIDDEN.name());
        assertThat(outcome(() -> assignmentService.reopen(f.leader, a.id(), new AssignmentReopenRequest("   ", 1))))
                .isEqualTo(ErrorCode.INVALID_INPUT.name());
        assertThat(outcome(() -> assignmentService.reopen(f.leader, a.id(), new AssignmentReopenRequest(REASON, 0))))
                .isEqualTo(ErrorCode.STALE_VERSION.name());
        assertThat(taskStatus(a.task().taskId())).isEqualTo("COMPLETED");
    }

    @Test
    void reopenAfterTheAssignmentEndedIs409() {
        AssignmentResponse a = acceptedByService(f.member);
        assignmentService.changeTaskStatus(f.member, a.id(), status(TaskStatus.COMPLETED, 0));
        groupService.removeMember(f.leader, f.groupId, f.member, null);

        assertThat(outcome(() -> assignmentService.reopen(f.leader, a.id(), new AssignmentReopenRequest(REASON, 1))))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(taskStatus(a.task().taskId())).as("the completed task is kept").isEqualTo("COMPLETED");
    }

    /**
     * Audit TGE-04 (TV1 2026-12-08): once the assignee who completed the task has left, the LEADER reopens the task
     * itself (POST /v1/assignments/tasks/{taskId}/reopen); while the assignment is in effect that path is 409.
     */
    @Test
    void leaderReopensACompletedTaskWhoseAssignmentEnded() {
        AssignmentResponse a = acceptedByService(f.member);
        long taskId = a.task().taskId();
        assignmentService.changeTaskStatus(f.member, a.id(), status(TaskStatus.COMPLETED, 0));
        assertThat(outcome(() -> assignmentService.reopenTask(f.leader, taskId, new AssignmentReopenRequest(REASON, 1))))
                .as("an eligible assignment is in effect").isEqualTo(ErrorCode.DATA_CONFLICT.name());
        groupService.removeMember(f.leader, f.groupId, f.member, null);

        assertThat(outcome(() -> assignmentService.reopenTask(f.member, taskId, new AssignmentReopenRequest(REASON, 1))))
                .isEqualTo(ErrorCode.FORBIDDEN.name());
        assertThat(outcome(() -> assignmentService.reopenTask(f.leader, taskId, new AssignmentReopenRequest(REASON, 0))))
                .isEqualTo(ErrorCode.STALE_VERSION.name());
        assertThat(taskStatus(taskId)).isEqualTo("COMPLETED");

        assertThat(assignmentService.reopenTask(f.leader, taskId, new AssignmentReopenRequest(REASON, 1)).taskStatus())
                .isEqualTo("TODO");

        assertThat(taskStatus(taskId)).isEqualTo("TODO");
        assertThat(f.assignmentStatus(a.id())).as("the ended assignment stays ended").isEqualTo("REVOKED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'TASK_REOPENED' AND actor_user_id = ? AND reason_text = ? "
                + "AND task_status_before = 'COMPLETED' AND task_status_after = 'TODO'",
                Integer.class, a.id(), f.leader, REASON)).isEqualTo(1);
        assertThat(outcome(() -> assignmentService.reopenTask(f.leader, taskId, new AssignmentReopenRequest(REASON, 2))))
                .as("no longer COMPLETED").isEqualTo(ErrorCode.DATA_CONFLICT.name());
    }

    // ------------------------------------------------------------------------ complete versus cancel/revoke

    @Test
    void aCompletedTaskMustBeReopenedBeforeRevokeOrCancel() {
        AssignmentResponse a = acceptedByService(f.member);
        assignmentService.changeTaskStatus(f.member, a.id(), status(TaskStatus.COMPLETED, 0));

        assertThat(outcome(() -> assignmentService.revoke(f.leader, a.id(), REASON)))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(outcome(() -> assignmentService.cancelTask(f.leader, a.task().taskId(),
                new AssignmentReopenRequest(REASON, 1)))).isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(f.assignmentStatus(a.id())).isEqualTo("ACCEPTED");
    }

    @Test
    void cancelEndsTheEffectiveAssignmentWhileRevokeLeavesTheTaskAvailable() {
        AssignmentResponse revokedOne = acceptedByService(f.member);
        assignmentService.changeTaskStatus(f.member, revokedOne.id(), status(TaskStatus.IN_PROGRESS, 0));
        assignmentService.revoke(f.leader, revokedOne.id(), REASON);
        assertThat(taskStatus(revokedOne.task().taskId())).as("revoke keeps the task").isEqualTo("IN_PROGRESS");
        assertThat(jdbc.queryForObject("SELECT ended_reason_code FROM task_assignments WHERE id = ?", String.class,
                revokedOne.id())).isEqualTo("LEADER_REVOKED");
        assertThat(jdbc.queryForObject("SELECT ended_reason_text FROM task_assignments WHERE id = ?", String.class,
                revokedOne.id())).isEqualTo(REASON);
        assertThat(notifications(f.member, "ASSIGNMENT_REVOKED")).hasSize(1);

        AssignmentResponse cancelledOne = acceptedByService(f.other);
        assignmentService.cancelTask(f.leader, cancelledOne.task().taskId(), new AssignmentReopenRequest(REASON, 0));
        assertThat(taskStatus(cancelledOne.task().taskId())).isEqualTo("CANCELLED");
        assertThat(f.assignmentStatus(cancelledOne.id())).isEqualTo("REVOKED");
        assertThat(jdbc.queryForObject("SELECT ended_reason_code FROM task_assignments WHERE id = ?", String.class,
                cancelledOne.id())).isEqualTo("TASK_CANCELLED");
        assertThat(historyEvents(cancelledOne.id())).endsWith("TASK_CANCELLED");
        assertThat(notifications(f.other, "TASK_CANCELLED")).hasSize(1);
        // A cancelled task cannot be cancelled again or assigned.
        assertThat(outcome(() -> assignmentService.cancelTask(f.leader, cancelledOne.task().taskId(),
                new AssignmentReopenRequest(REASON, 1)))).isEqualTo(ErrorCode.DATA_CONFLICT.name());
        assertThat(outcome(() -> assignmentService.create(f.leader,
                new AssignmentCreateRequest(f.member, null, cancelledOne.task().taskId()))))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());
    }

    @Test
    void revokeAndCancelNeedANonblankReason() {
        AssignmentResponse a = acceptedByService(f.member);

        assertThat(outcome(() -> assignmentService.revoke(f.leader, a.id(), "  ")))
                .isEqualTo(ErrorCode.INVALID_INPUT.name());
        assertThat(outcome(() -> assignmentService.cancelTask(f.leader, a.task().taskId(),
                new AssignmentReopenRequest("", 0)))).isEqualTo(ErrorCode.INVALID_INPUT.name());
        assertThat(f.assignmentStatus(a.id())).isEqualTo("ACCEPTED");
    }

    @Test
    void cancelIsAuthorizedAgainstTheTasksActualGroup() {
        AssignmentResponse a = acceptedByService(f.member);
        // The caller leads another group, not this task's group.
        long otherGroup = jdbc.queryForObject("INSERT INTO team_groups (created_by_user_id, group_name, description) "
                + "VALUES (?, 'Elsewhere', '') RETURNING id", Long.class, f.other);
        jdbc.update("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'LEADER')", otherGroup, f.other);
        try {
            assertThat(outcome(() -> assignmentService.cancelTask(f.other, a.task().taskId(),
                    new AssignmentReopenRequest(REASON, 0)))).isEqualTo(ErrorCode.FORBIDDEN.name());
            assertThat(taskStatus(a.task().taskId())).isEqualTo("TODO");
        } finally {
            jdbc.update("DELETE FROM group_members WHERE group_id = ?", otherGroup);
            jdbc.update("DELETE FROM team_groups WHERE id = ?", otherGroup);
        }
    }

    // --------------------------------------------------------------------------------------- reassignment

    @Test
    void reassignKeepsTheTaskStoresRemainingMinutesAndLeavesCompletedMinutesWithTheOriginalAssignment() {
        AssignmentResponse first = acceptedByService(f.member);
        long task = first.task().taskId();
        assignmentService.changeTaskStatus(f.member, first.id(), status(TaskStatus.IN_PROGRESS, 0));
        long done = completedSession(first.id(), task, f.member, 60);
        assignmentService.revoke(f.leader, first.id(), REASON);

        // Earlier progress: remainingMinutes is required and bounded by the task estimate.
        assertThat(outcome(() -> assignmentService.create(f.leader, new AssignmentCreateRequest(f.other, null, task))))
                .isEqualTo(ErrorCode.INVALID_INPUT.name());
        assertThat(outcome(() -> assignmentService.create(f.leader,
                new AssignmentCreateRequest(f.other, null, task, 500)))).isEqualTo(ErrorCode.INVALID_INPUT.name());

        AssignmentResponse second = assignmentService.create(f.leader,
                new AssignmentCreateRequest(f.other, null, task, 45));

        assertThat(second.task().taskId()).isEqualTo(task);
        assertThat(second.id()).isNotEqualTo(first.id());
        assertThat(second.budgetMinutes()).isEqualTo(45);
        assertThat(second.assignmentStatus().name()).isEqualTo("PENDING");
        assertThat(taskStatus(task)).as("the new attempt starts in TODO").isEqualTo("TODO");
        // Completed minutes stay with the original owner and assignment.
        assertThat(jdbc.queryForObject("SELECT user_id FROM schedule_sessions WHERE id = ?", Long.class, done))
                .isEqualTo(f.member);
        assertThat(jdbc.queryForObject("SELECT assignment_id FROM schedule_sessions WHERE id = ?", Long.class, done))
                .isEqualTo(first.id());
        assertThat(jdbc.queryForObject("SELECT completed_minutes FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'REVOKED'", Integer.class, first.id())).isEqualTo(60);
        assertThat(jdbc.queryForObject("SELECT task_id FROM task_assignments WHERE id = ?", Long.class, first.id()))
                .as("the old assignment keeps its identity").isEqualTo(task);
    }

    @Test
    void remainingMinutesIsRejectedWithoutEarlierProgress() {
        AssignmentResponse first = acceptedByService(f.member);
        assignmentService.revoke(f.leader, first.id(), REASON);

        assertThat(outcome(() -> assignmentService.create(f.leader,
                new AssignmentCreateRequest(f.other, null, first.task().taskId(), 30))))
                .isEqualTo(ErrorCode.INVALID_INPUT.name());
        AssignmentResponse second = assignmentService.create(f.leader,
                new AssignmentCreateRequest(f.other, null, first.task().taskId()));
        assertThat(second.budgetMinutes()).as("no progress: the whole estimate").isEqualTo(120);
    }

    @Test
    void duplicateReassignmentCreatesOnlyOneActiveAssignment() throws Exception {
        AssignmentResponse first = acceptedByService(f.member);
        assignmentService.revoke(f.leader, first.id(), REASON);
        long task = first.task().taskId();

        List<String> results = race(transactionManager, jdbc,
                () -> assignmentService.create(f.leader, new AssignmentCreateRequest(f.other, null, task)),
                () -> assignmentService.create(f.leader, new AssignmentCreateRequest(f.member, null, task)));

        assertThat(results).containsExactly("OK", ErrorCode.ASSIGNMENT_ALREADY_ACTIVE.name());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM task_assignments WHERE task_id = ? "
                + "AND status IN ('PENDING','ACCEPTED')", Integer.class, task)).isEqualTo(1);
    }

    // -------------------------------------------------------------------------- scheduling budget charging

    /** A draft of one 30-minute session of {@code assignment}, confirmed by the owner. Returns the outcome. */
    private String confirmDraftOf30Minutes(long owner, long task, long assignment) {
        long proposal = f.proposal(owner, "PROPOSED");
        f.session(proposal, task, owner, assignment, Fixture.tomorrowAt(10),
                Fixture.tomorrowAt(10).plus(Duration.ofMinutes(30)), "PROPOSED");
        return outcome(() -> scheduleService.confirmProposal(owner, proposal, new ConfirmRequest(0)));
    }

    @Test
    void confirmedAndCompletedSessionsConsumeTheBudgetButCancelledOnesDoNot() {
        // Budget 30; a CANCELLED 30-minute session of the same assignment is not charged.
        long taskA = f.groupTask("Budget A", 120);
        long assignmentA = f.assignment(taskA, f.member, "ACCEPTED", 30);
        long cancelledProposal = f.proposal(f.member, "CONFIRMED");
        long cancelled = f.session(cancelledProposal, taskA, f.member, assignmentA, Fixture.tomorrowAt(14),
                Fixture.tomorrowAt(14).plus(Duration.ofMinutes(30)), "CANCELLED");
        assertThat(confirmDraftOf30Minutes(f.member, taskA, assignmentA)).isEqualTo("OK");
        assertThat(f.sessionStatus(cancelled)).isEqualTo("CANCELLED");

        // Budget 30; a CONFIRMED 20-minute session leaves 10: a 30-minute draft exceeds it.
        long taskB = f.groupTask("Budget B", 120);
        long assignmentB = f.assignment(taskB, f.other, "ACCEPTED", 30);
        f.availableAllWeek(f.other);
        long confirmedProposal = f.proposal(f.other, "CONFIRMED");
        f.session(confirmedProposal, taskB, f.other, assignmentB, Fixture.tomorrowAt(15),
                Fixture.tomorrowAt(15).plus(Duration.ofMinutes(20)), "CONFIRMED");
        assertThat(confirmDraftOf30Minutes(f.other, taskB, assignmentB))
                .isEqualTo(ErrorCode.CONSTRAINT_VIOLATION.name());
    }

    // ----------------------------------------------------------------- leave / removal / rejoin

    @Test
    void leavingEndsPendingAndAcceptedAssignmentsAndRejoiningNeedsANewOne() {
        AssignmentResponse accepted = acceptedByService(f.member);
        AssignmentResponse pending = assignmentService.create(f.leader, new AssignmentCreateRequest(f.member,
                new AssignmentCreateRequest.NewGroupTask(f.groupId, "Pending one", "", null, "LOW", "PROJECT", 30),
                null));
        long acceptedTask = accepted.task().taskId();

        groupService.removeMember(f.member, f.groupId, f.member, null);

        for (long id : List.of(accepted.id(), pending.id())) {
            assertThat(f.assignmentStatus(id)).isEqualTo("REVOKED");
            assertThat(jdbc.queryForObject("SELECT ended_reason_code FROM task_assignments WHERE id = ?",
                    String.class, id)).isEqualTo("MEMBERSHIP_ENDED");
            assertThat(f.historyCount(id, "MEMBERSHIP_ENDED")).isEqualTo(1);
        }
        // Three: the two above and the fixture's own assignment of the same member.
        assertThat(notifications(f.leader, "ASSIGNMENT_MEMBERSHIP_ENDED")).hasSize(3);

        // Rejoin (admission reset) does not revive the ended assignment.
        jdbc.update("UPDATE group_members SET status = 'ACTIVE', left_at = NULL, joined_at = CURRENT_TIMESTAMP "
                + "WHERE group_id = ? AND user_id = ?", f.groupId, f.member);
        assertThat(outcome(() -> assignmentService.accept(f.member, pending.id(), pending.task().taskVersion())))
                .isEqualTo(ErrorCode.DATA_CONFLICT.name());

        // Same assignee again: a new assignment on the same task; a different assignee works too.
        AssignmentResponse again = assignmentService.create(f.leader, new AssignmentCreateRequest(f.member, null,
                acceptedTask));
        assertThat(again.id()).isNotEqualTo(accepted.id());
        assertThat(again.task().taskId()).isEqualTo(acceptedTask);
        assignmentService.revoke(f.leader, again.id(), REASON);
        AssignmentResponse different = assignmentService.create(f.leader, new AssignmentCreateRequest(f.other, null,
                acceptedTask));
        assertThat(different.assigneeUserId()).isEqualTo(f.other);
    }

    @Test
    void removalByTheLeaderNotifiesTheRemovedMemberAndKeepsTheOtherScopes() {
        AssignmentResponse mine = acceptedByService(f.member);
        AssignmentResponse theirs = acceptedByService(f.other);

        groupService.removeMember(f.leader, f.groupId, f.member, null);

        assertThat(f.assignmentStatus(mine.id())).isEqualTo("REVOKED");
        assertThat(f.assignmentStatus(theirs.id())).isEqualTo("ACCEPTED");
        // The fixture's own assignment of the member ended too.
        assertThat(notifications(f.member, "ASSIGNMENT_MEMBERSHIP_ENDED")).hasSize(2);
        assertThat(notifications(f.other, "ASSIGNMENT_MEMBERSHIP_ENDED")).isEmpty();
        assertThat(jdbc.queryForObject("SELECT ended_by_user_id FROM task_assignments WHERE id = ?", Long.class,
                mine.id())).isEqualTo(f.leader);
    }

    /** Audit TGE-05: the successor, not the leaving LEADER, is told that the old LEADER's assignments ended. */
    @Test
    void aLeaderLeavingWithAssignmentsNotifiesTheSuccessor() {
        AssignmentResponse own = acceptedByService(f.leader);
        Long successor = groupService.getGroup(f.leader, f.groupId).successorUserId();
        assertThat(successor).isNotNull().isNotEqualTo(f.leader);

        groupService.removeMember(f.leader, f.groupId, f.leader, successor);

        assertThat(f.assignmentStatus(own.id())).isEqualTo("REVOKED");
        assertThat(jdbc.queryForObject("SELECT ended_reason_code FROM task_assignments WHERE id = ?", String.class,
                own.id())).isEqualTo("MEMBERSHIP_ENDED");
        assertThat(notifications(successor, "ASSIGNMENT_MEMBERSHIP_ENDED")).hasSize(1);
        assertThat(notifications(f.leader, "ASSIGNMENT_MEMBERSHIP_ENDED")).isEmpty();
        long notSuccessor = successor == f.member ? f.other : f.member;
        assertThat(notifications(notSuccessor, "ASSIGNMENT_MEMBERSHIP_ENDED")).isEmpty();
    }
}
