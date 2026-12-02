package group16.webapp.modules.dashboard;

import static group16.webapp.support.PgLockCoordinator.outcome;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.dto.AssignmentHistoryItemResponse;
import group16.webapp.modules.assignment.dto.AssignmentReopenRequest;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.service.AssignmentHistoryService;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.modules.dashboard.dto.DashboardSummaryResponse;
import group16.webapp.modules.dashboard.dto.GroupDashboardResponse;
import group16.webapp.modules.dashboard.service.DashboardService;
import group16.webapp.modules.dashboard.service.GroupDashboardService;
import group16.webapp.modules.group.service.GroupService;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * WP-6a on PostgreSQL 16 through the real services (committed rows): the personal summary and the group dashboard
 * after complete, reopen, revoke, reassign and leave/rejoin; duplicate assignment rows counted once; the history
 * snapshot written with each new event; own scope, cross-account isolation, former-member privacy and a stable page
 * order. The Fixture's task (120 minutes, ACCEPTED by {@code member}) is the first task of the group.
 */
class DashboardHistoryLifecyclePgTests extends PostgresContainerTest {

    private static final String REASON = "Plan changed after review";

    @Autowired private AssignmentService assignmentService;
    @Autowired private AssignmentHistoryService historyService;
    @Autowired private GroupService groupService;
    @Autowired private DashboardService dashboardService;
    @Autowired private GroupDashboardService groupDashboardService;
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

    private int taskVersion(long taskId) {
        return jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, taskId);
    }

    private void complete(long user, long assignmentId, long taskId) {
        assignmentService.changeTaskStatus(user, assignmentId,
                new AssignmentTaskStatusRequest(TaskStatus.COMPLETED, taskVersion(taskId)));
    }

    private DashboardSummaryResponse summary(long user) {
        return dashboardService.getSummary(user);
    }

    private GroupDashboardResponse group() {
        return groupDashboardService.get(f.leader, f.groupId);
    }

    @Test
    void countsStayConsistentThroughCompleteReopenRevokeReassignAndLeaveRejoin() {
        // Baseline: one group task, accepted by member.
        assertThat(summary(f.member).total()).isEqualTo(1);
        assertThat(summary(f.other).total()).isZero();
        GroupDashboardResponse start = group();
        assertThat(start.totalTasks()).isEqualTo(1);
        assertThat(start.todo()).isEqualTo(1);
        assertThat(start.workloads()).singleElement().satisfies(w -> {
            assertThat(w.assigneeUserId()).isEqualTo(f.member);
            assertThat(w.acceptedAssignments()).isEqualTo(1);
        });

        // Complete: counted once, attributed to the recorded actor (the assignee). The task is in the history of both.
        complete(f.member, f.assignmentId, f.taskId);
        assertThat(summary(f.member).completed()).isEqualTo(1);
        GroupDashboardResponse done = group();
        assertThat(done.completed()).isEqualTo(1);
        assertThat(done.completionRate()).isEqualTo(1.0);
        assertThat(done.completedBy()).singleElement().satisfies(c -> {
            assertThat(c.userId()).isEqualTo(f.member);
            assertThat(c.completedTasks()).isEqualTo(1);
        });
        assertThat(done.completedUnattributed()).isZero();
        assertThat(done.workloads()).as("a completed task is no workload").isEmpty();

        // Reopen: back to open work, no stale attribution.
        assignmentService.reopen(f.leader, f.assignmentId, new AssignmentReopenRequest(REASON, taskVersion(f.taskId)));
        GroupDashboardResponse reopened = group();
        assertThat(reopened.completed()).isZero();
        assertThat(reopened.completedBy()).isEmpty();
        assertThat(reopened.workloads()).hasSize(1);

        // Complete again, then a second assignment row (reassign after revoke) must not double count the task.
        complete(f.member, f.assignmentId, f.taskId);
        assertThat(group().completed()).isEqualTo(1);
        assignmentService.reopen(f.leader, f.assignmentId, new AssignmentReopenRequest(REASON, taskVersion(f.taskId)));
        assignmentService.revoke(f.leader, f.assignmentId, REASON);
        assertThat(summary(f.member).total()).as("a revoked assignment no longer counts").isZero();
        GroupDashboardResponse revoked = group();
        assertThat(revoked.totalTasks()).as("the task is still one task").isEqualTo(1);
        assertThat(revoked.workloads()).isEmpty();

        var reassigned = assignmentService.create(f.leader, new AssignmentCreateRequest(f.other, null, f.taskId));
        assignmentService.accept(f.other, reassigned.id(), reassigned.task().taskVersion());
        assertThat(summary(f.other).total()).isEqualTo(1);
        assertThat(summary(f.member).total()).isZero();
        GroupDashboardResponse second = group();
        assertThat(second.totalTasks()).isEqualTo(1);
        assertThat(second.workloads()).singleElement().satisfies(w -> assertThat(w.assigneeUserId()).isEqualTo(f.other));

        // The new assignee completes: attributed to them, not to the earlier assignee.
        complete(f.other, reassigned.id(), f.taskId);
        assertThat(group().completedBy()).singleElement()
                .satisfies(c -> assertThat(c.userId()).isEqualTo(f.other));

        // The assignee leaves: their assignment ends, group counts of tasks are unchanged, their summary has nothing.
        groupService.removeMember(f.other, f.groupId, f.other, null);
        assertThat(summary(f.other).total()).isZero();
        assertThat(group().totalTasks()).isEqualTo(1);
        assertThat(group().workloads()).isEmpty();
        // Totals are unchanged, but the former member is no longer named: one anonymous aggregate, distinct from
        // "unattributed" (no evidence).
        GroupDashboardResponse afterLeave = group();
        assertThat(afterLeave.completed()).isEqualTo(1);
        assertThat(afterLeave.completedBy()).isEmpty();
        assertThat(afterLeave.completedByFormerMembers()).isEqualTo(1);
        assertThat(afterLeave.completedUnattributed()).isZero();
        assertThat(afterLeave.toString()).doesNotContain(String.valueOf(f.other) + ",").doesNotContain("userId=" + f.other);
        // The evidence itself is still in the Leader's history scope.
        assertThat(historyService.groupHistory(f.leader, f.groupId, 0, 100).content())
                .anyMatch(h -> "TASK_COMPLETED".equals(h.eventType()) && f.other == h.actorUserId());

        // Rejoining (admission reset) does not revive the ended assignment.
        jdbc.update("UPDATE group_members SET status = 'ACTIVE', left_at = NULL, joined_at = CURRENT_TIMESTAMP "
                + "WHERE group_id = ? AND user_id = ?", f.groupId, f.other);
        assertThat(summary(f.other).total()).isZero();
        assertThat(group().workloads()).isEmpty();
    }

    @Test
    void historyCarriesTheSnapshotIsOwnScopedAndAFormerMemberKeepsOnlyTheirOwnRows() {
        var created = assignmentService.create(f.leader, new AssignmentCreateRequest(f.member,
                new AssignmentCreateRequest.NewGroupTask(f.groupId, "Snapshot task", "", null, "HIGH", "PROJECT", 30),
                null));
        assignmentService.accept(f.member, created.id(), created.task().taskVersion());
        var theirs = assignmentService.create(f.leader, new AssignmentCreateRequest(f.other,
                new AssignmentCreateRequest.NewGroupTask(f.groupId, "Other task", "", null, "HIGH", "PROJECT", 30),
                null));

        // New events carry the names as they were written.
        assertThat(jdbc.queryForMap("SELECT task_title, group_name FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'CREATED'", created.id()))
                .containsEntry("task_title", "Snapshot task").containsEntry("group_name", "Lifecycle");

        // A later rename does not rewrite what was recorded.
        jdbc.update("UPDATE tasks SET title = 'Renamed' WHERE id = ?", created.task().taskId());
        jdbc.update("UPDATE team_groups SET group_name = 'Renamed group' WHERE id = ?", f.groupId);

        PageResponse<AssignmentHistoryItemResponse> mine = historyService.myHistory(f.member, 0, 100);
        assertThat(mine.content()).isNotEmpty().allSatisfy(h -> assertThat(h.assigneeUserId()).isNull());
        assertThat(mine.content()).extracting(AssignmentHistoryItemResponse::assignmentId)
                .doesNotContain(theirs.id());
        assertThat(mine.content()).filteredOn(h -> h.assignmentId().equals(created.id()))
                .extracting(AssignmentHistoryItemResponse::taskTitle).containsOnly("Snapshot task");

        // The other account sees only their own assignment.
        assertThat(historyService.myHistory(f.other, 0, 100).content())
                .extracting(AssignmentHistoryItemResponse::assignmentId).containsOnly(theirs.id());
        assertThat(historyService.myHistory(f.leader, 0, 100).content()).isEmpty();

        // Leave: own history stays (with the end event), live group access does not.
        groupService.removeMember(f.member, f.groupId, f.member, null);
        PageResponse<AssignmentHistoryItemResponse> after = historyService.myHistory(f.member, 0, 100);
        assertThat(after.content()).extracting(AssignmentHistoryItemResponse::eventType).contains("MEMBERSHIP_ENDED");
        assertThat(after.content()).allSatisfy(h -> assertThat(h.canOpen()).isFalse());
        assertThat(outcome(() -> historyService.groupHistory(f.member, f.groupId, 0, 20)))
                .isEqualTo(ErrorCode.FORBIDDEN.name());
        assertThat(outcome(() -> groupDashboardService.get(f.member, f.groupId))).isEqualTo(ErrorCode.FORBIDDEN.name());
        // Members and outsiders never get the group history either.
        assertThat(outcome(() -> historyService.groupHistory(f.other, f.groupId, 0, 20)))
                .isEqualTo(ErrorCode.FORBIDDEN.name());
    }

    @Test
    void pagesInAStableTotalOrderWithoutGapsOrDuplicates() {
        var created = assignmentService.create(f.leader, new AssignmentCreateRequest(f.member,
                new AssignmentCreateRequest.NewGroupTask(f.groupId, "Paged", "", null, "HIGH", "PROJECT", 30), null));
        assignmentService.accept(f.member, created.id(), created.task().taskVersion());
        for (int i = 0; i < 3; i++) {
            complete(f.member, created.id(), created.task().taskId());
            assignmentService.reopen(f.leader, created.id(),
                    new AssignmentReopenRequest(REASON, taskVersion(created.task().taskId())));
        }
        long total = historyService.groupHistory(f.leader, f.groupId, 0, 100).totalElements();
        assertThat(total).isGreaterThanOrEqualTo(8);

        for (boolean personal : new boolean[] {false, true}) {
            List<Long> seen = new ArrayList<>();
            for (int page = 0; ; page++) {
                PageResponse<AssignmentHistoryItemResponse> p = personal
                        ? historyService.myHistory(f.member, page, 3)
                        : historyService.groupHistory(f.leader, f.groupId, page, 3);
                p.content().forEach(h -> seen.add(h.id()));
                if (p.last()) {
                    break;
                }
            }
            Set<Long> unique = new HashSet<>(seen);
            assertThat(unique).as("no duplicate across pages").hasSameSizeAs(seen);
            PageResponse<AssignmentHistoryItemResponse> whole = personal
                    ? historyService.myHistory(f.member, 0, 100)
                    : historyService.groupHistory(f.leader, f.groupId, 0, 100);
            assertThat(seen).as("same order as one big page").containsExactlyElementsOf(
                    whole.content().stream().map(AssignmentHistoryItemResponse::id).toList());
        }
    }

    @Test
    void legacyRowsWithoutTimeActorOrSnapshotStayUnknown() {
        // A V18 BACKFILL-shaped row: no proven time, no actor, no snapshot.
        jdbc.update("INSERT INTO assignment_history (assignment_id, seq, task_id, group_id, assignee_user_id, "
                + "event_type, source) VALUES (?, 90, ?, ?, ?, 'REVOKED', 'BACKFILL')", f.assignmentId, f.taskId,
                f.groupId, f.member);
        var rows = historyService.myHistory(f.member, 0, 100).content();
        AssignmentHistoryItemResponse legacy = rows.get(rows.size() - 1);
        assertThat(legacy.source()).isEqualTo("BACKFILL");
        assertThat(legacy.occurredAt()).isNull();
        assertThat(legacy.actorType()).isEqualTo("UNKNOWN");
        assertThat(legacy.taskTitle()).isNull();
        assertThat(legacy.snapshotAvailable()).isFalse();
        // The group view reports the same facts and never invents an actor.
        var groupRows = historyService.groupHistory(f.leader, f.groupId, 0, 100).content();
        assertThat(groupRows.get(groupRows.size() - 1).actorUserId()).isNull();
    }

    @Test
    void zeroDenominatorAndCancelledOnlyGroupHaveNoRate() {
        var created = assignmentService.create(f.leader, new AssignmentCreateRequest(f.other,
                new AssignmentCreateRequest.NewGroupTask(f.groupId, "To cancel", "", null, "HIGH", "PROJECT", 30),
                null));
        jdbc.update("UPDATE tasks SET status = 'CANCELLED' WHERE id = ?", f.taskId);
        jdbc.update("UPDATE tasks SET status = 'CANCELLED' WHERE id = ?", created.task().taskId());
        GroupDashboardResponse g = group();
        assertThat(g.cancelled()).isEqualTo(2);
        assertThat(g.completionDenominator()).isZero();
        assertThat(g.completionRate()).isNull();
        assertThat(g.workloads()).as("cancelled tasks are no workload").isEmpty();
    }
}
