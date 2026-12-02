package group16.webapp.modules.dashboard.dto;

import java.util.List;

/**
 * WP-6a group dashboard, counted per Task (never per assignment), for the group's ACTIVE members.
 *
 * <p>{@code cancelled} is reported on its own and is outside {@code completionDenominator}
 * ({@code totalTasks - cancelled}); {@code completionRate} is {@code completed / completionDenominator}, or null when
 * the denominator is 0 (the client shows "no tasks to measure yet"). {@code workloads} count the current eligible
 * PENDING/ACCEPTED assignments of open tasks per assignee. {@code completedBy} attributes COMPLETED tasks to the
 * user recorded by the completion event, but lists only users who are ACTIVE members now; completions recorded for
 * people who have left are summed anonymously in {@code completedByFormerMembers} (no id), and the rest is
 * {@code completedUnattributed} (legacy or unrecorded). The three parts always add up to {@code completed}.
 * Only user ids of current members are returned: names come from the group member list.
 */
public record GroupDashboardResponse(
        Long groupId,
        int totalTasks,
        int todo,
        int inProgress,
        int completed,
        int cancelled,
        int completionDenominator,
        Double completionRate,
        List<WorkloadItem> workloads,
        List<CompletedByItem> completedBy,
        int completedByFormerMembers,
        int completedUnattributed
) {
    public record WorkloadItem(Long assigneeUserId, long pendingAssignments, long acceptedAssignments) {
    }

    public record CompletedByItem(Long userId, long completedTasks) {
    }
}
