package group16.webapp.modules.assignment.api;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Read-only contract of the assignment module for the group read layer (WP-2b). Kept apart from
 * {@link AssignmentApi} so the write-side service does not change. The task module must not call back (CG-10).
 */
public interface AssignmentReadApi {

    /**
     * The PENDING or ACCEPTED assignment of each given task, in one query (BR-04 allows at most one per task).
     * Tasks without one are absent from the map. Membership of the assignee is not checked here.
     */
    Map<Long, EffectiveAssignment> effectiveAssignments(Collection<Long> taskIds);

    /**
     * What a Leader must send to give an existing task to someone again (WP-5), computed by the same policy as the
     * mutation ({@code POST /v1/assignments} with {@code taskId}). {@code required} is true for a task with earlier
     * progress; {@code remainingMinutesMin} is 1 and {@code remainingMinutesMax} is the task estimate. Empty for a
     * missing, deleted, personal, COMPLETED or CANCELLED task. The caller has already checked LEADER rights.
     */
    default Optional<ReassignRequirement> reassignRequirement(Long groupId, Long taskId) {
        return Optional.empty();
    }

    /** WP-6a: eligible open assignments per assignee of a group, split by status. Empty by default. */
    default List<AssigneeWorkload> groupWorkloads(Long groupId) {
        return List.of();
    }

    /**
     * WP-6a: how many of the group's currently COMPLETED leaf tasks (Q6) each user completed, from the recorded
     * TASK_COMPLETED events only. Tasks without such evidence are not counted here.
     */
    default Map<Long, Long> completionsByActor(Long groupId) {
        return Map.of();
    }

    record AssigneeWorkload(Long assigneeUserId, long pending, long accepted) {
    }

    record ReassignRequirement(boolean required, int remainingMinutesMin, int remainingMinutesMax) {
    }

    /** Assignee and status only: no reason, no assigner, no history. */
    record EffectiveAssignment(Long assigneeUserId, AssignmentStatus status) {
    }
}
