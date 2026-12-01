package group16.webapp.modules.assignment.api;

import java.util.Collection;
import java.util.Map;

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

    /** Assignee and status only: no reason, no assigner, no history. */
    record EffectiveAssignment(Long assigneeUserId, AssignmentStatus status) {
    }
}
