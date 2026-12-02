package group16.webapp.modules.assignment.api;

import java.time.Instant;
import java.util.Collection;
import java.util.Map;
import java.util.Set;

/**
 * Public contract of the assignment module for other modules. Deliberately minimal: the assignment module
 * calls TaskApi, so the task module must not call back into this module (CG-10). Implemented in AS-02.
 */
public interface AssignmentApi {

    /**
     * Ids of the tasks with an eligible assignment for this assignee (HC-08; used by SC-05b and SC-07 and the
     * dashboard): ACCEPTED, not flagged legacy-ambiguous, and the assignee is still an ACTIVE member of the group
     * whose current admission began no later than the assignment (D18, WP-3). Unlocked read.
     */
    Set<Long> acceptedTaskIds(Long userId);

    /** An eligible ACCEPTED assignment as the schedule module needs it. {@code budgetMinutes} is null for legacy rows. */
    record EligibleAssignment(Long assignmentId, Long taskId, Integer budgetMinutes) {
    }

    /** The user's eligible assignments keyed by task id (group tasks only). Unlocked read for Generate and Edit. */
    default Map<Long, EligibleAssignment> eligibleAssignmentsByTask(Long userId) {
        // Test stand-ins written as lambdas only know acceptedTaskIds; they carry no assignment identity.
        Map<Long, EligibleAssignment> result = new java.util.HashMap<>();
        for (Long taskId : acceptedTaskIds(userId)) {
            result.put(taskId, new EligibleAssignment(null, taskId, null));
        }
        return result;
    }

    /** State of one assignment read under the Confirm lock. */
    record ConfirmLock(Long assignmentId, Long taskId, boolean eligible, Integer budgetMinutes) {
    }

    /**
     * WP-3 lock protocol for Confirm: takes the groups FOR SHARE in ascending id order, then the assignments FOR
     * SHARE in ascending id order, and returns each assignment's state read under those locks. {@code eligible}
     * is false for an unknown assignment, one of another owner, a non-ACCEPTED, ended or legacy-ambiguous one, or
     * one whose assignee left (or rejoined after it was created). Must run inside the caller's transaction.
     */
    default Map<Long, ConfirmLock> lockForConfirm(Long ownerUserId, Collection<Long> groupIds,
                                                  Collection<Long> assignmentIds) {
        return Map.of();
    }

    /**
     * Complete Session, lock part: group FOR SHARE, then the assignment FOR UPDATE (the command increments the
     * assignment's lifecycle_seq), then the historical eligibility check for a session that ended at
     * {@code sessionEndAt}: the assignment belongs to {@code ownerUserId} and {@code taskId}, is not
     * legacy-ambiguous, and is either still open (ACCEPTED) or terminal with a known end time at or after the
     * session end. Must run inside the caller's transaction.
     *
     * @throws group16.webapp.common.exception.AppException RESOURCE_NOT_FOUND for a missing assignment or task;
     *         DATA_CONFLICT when historical eligibility cannot be established (terminal with an unknown end time,
     *         ended before the session ended, wrong owner/task, legacy-ambiguous)
     */
    default void lockForSessionCompletion(Long assignmentId, Long ownerUserId, Long taskId, Instant sessionEndAt) {
        throw new UnsupportedOperationException("lockForSessionCompletion");
    }

    /**
     * WP-5: the Leader's versioned update of a Group Task (PUT /v1/groups/{groupId}/tasks/{taskId}). Lock order:
     * group FOR UPDATE, effective assignment, the recipient's owner schedule lock, task row. 403 for anyone but the
     * current LEADER of {@code groupId}; 404 for a task that is missing, deleted, personal or of another group;
     * 409 DATA_CONFLICT for a COMPLETED or CANCELLED task; 409 STALE_VERSION for an old version; 400 INVALID_INPUT
     * with fieldErrors for invalid content. Notifies only the current eligible recipient, only on a real change.
     */
    default group16.webapp.modules.task.api.GroupTaskUpdateResult updateGroupTask(
            Long callerId, Long groupId, Long taskId,
            group16.webapp.modules.task.api.GroupTaskUpdateCommand command) {
        throw new UnsupportedOperationException("updateGroupTask");
    }

    /** Complete Session, write part: appends the SESSION_COMPLETED history row (assignment already locked). */
    default void recordSessionCompleted(Long assignmentId, Long sessionId, int sessionMinutes, Long actorUserId,
                                        Instant now) {
        throw new UnsupportedOperationException("recordSessionCompleted");
    }

    /** The assignment a deadline reminder of a group task is addressed to, as read under the locks. */
    record ReminderRecipient(Long assignmentId, Long assigneeUserId) {
    }

    /**
     * WP-6b: lock part of the reminder recheck for a group task, in the lock order: the task's group FOR SHARE, then
     * the effective assignment FOR SHARE (re-read after the lock). Returns the assignment only when it is ACCEPTED,
     * not legacy-ambiguous and its assignee is an ACTIVE member admitted no later than the assignment; empty
     * otherwise (no assignment, PENDING, revoked, ineligible, deleted or personal task). Must run inside the
     * caller's transaction; the caller takes the task row after it.
     */
    default java.util.Optional<ReminderRecipient> lockReminderRecipient(Long taskId) {
        throw new UnsupportedOperationException("lockReminderRecipient");
    }
}
