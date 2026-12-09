package group16.webapp.modules.dashboard.service;

import group16.webapp.modules.assignment.api.AssignmentReadApi;
import group16.webapp.modules.dashboard.dto.GroupDashboardResponse;
import group16.webapp.modules.group.api.GroupAccessApi;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * WP-6a group dashboard. Any ACTIVE member of the group may read it (403 otherwise, 404 for a missing group). Task
 * counts, the completion rate and the completions per member cover leaf tasks only (Q6, D19); workloads (open
 * assignments per member) are unchanged by Q6.
 */
@Service
public class GroupDashboardService {

    private final GroupAccessApi groupAccessApi;
    private final TaskApi taskApi;
    private final AssignmentReadApi assignmentReadApi;

    public GroupDashboardService(GroupAccessApi groupAccessApi, TaskApi taskApi, AssignmentReadApi assignmentReadApi) {
        this.groupAccessApi = groupAccessApi;
        this.taskApi = taskApi;
        this.assignmentReadApi = assignmentReadApi;
    }

    @Transactional(readOnly = true)
    public GroupDashboardResponse get(Long callerId, Long groupId) {
        groupAccessApi.requireMember(groupId, callerId);

        Map<TaskStatus, Long> counts = taskApi.groupStatusCounts(groupId);
        int todo = count(counts, TaskStatus.TODO);
        int inProgress = count(counts, TaskStatus.IN_PROGRESS);
        int completed = count(counts, TaskStatus.COMPLETED);
        int cancelled = count(counts, TaskStatus.CANCELLED);
        int total = todo + inProgress + completed + cancelled;
        // CANCELLED is shown on its own and does not count against the group's completion rate.
        int denominator = total - cancelled;
        Double rate = denominator == 0 ? null : (double) completed / denominator;

        List<GroupDashboardResponse.WorkloadItem> workloads = assignmentReadApi.groupWorkloads(groupId).stream()
                .map(w -> new GroupDashboardResponse.WorkloadItem(w.assigneeUserId(), w.pending(), w.accepted()))
                .toList();
        Map<Long, Long> byActor = assignmentReadApi.completionsByActor(groupId);
        // Evidence-backed attribution is kept, but a user who has left is never named to current members: those
        // completions are one anonymous total, distinct from "unattributed" (no evidence at all).
        Set<Long> current = new HashSet<>(groupAccessApi.memberIds(groupId));
        List<GroupDashboardResponse.CompletedByItem> completedBy = byActor.entrySet().stream()
                .filter(e -> current.contains(e.getKey()))
                .map(e -> new GroupDashboardResponse.CompletedByItem(e.getKey(), e.getValue()))
                .toList();
        long attributed = byActor.values().stream().mapToLong(Long::longValue).sum();
        long named = completedBy.stream().mapToLong(GroupDashboardResponse.CompletedByItem::completedTasks).sum();
        int former = (int) (attributed - named);
        int unattributed = (int) Math.max(0, completed - attributed);

        return new GroupDashboardResponse(groupId, total, todo, inProgress, completed, cancelled, denominator, rate,
                workloads, completedBy, former, unattributed);
    }

    private static int count(Map<TaskStatus, Long> counts, TaskStatus status) {
        return counts.getOrDefault(status, 0L).intValue();
    }
}
