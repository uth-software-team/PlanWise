package group16.webapp.modules.task.api;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Public contract of the task module for other modules (CG-06). Implemented in TK-04.
 * The task module never calls the assignment module (CG-10): callers pass accepted task ids in.
 */
public interface TaskApi {

    /**
     * The user's personal TODO/IN_PROGRESS non-deleted tasks, plus those of {@code acceptedGroupTaskIds} that are
     * TODO/IN_PROGRESS and not deleted (HC-08). The caller gets the accepted ids from AssignmentApi.
     */
    List<SchedulableTask> schedulableTasks(Long userId, Collection<Long> acceptedGroupTaskIds);

    /**
     * Creates a personal task (status TODO) in the caller's transaction and returns its scheduling view. The schedule
     * module uses it to create a task and its first manual session atomically (E1). Default body only so existing
     * test stand-ins of this interface compile.
     */
    default SchedulableTask createPersonalTask(Long userId, NewPersonalTaskCommand command) {
        throw new UnsupportedOperationException("createPersonalTask");
    }

    /** Creates the single tasks row of a group task (status TODO) and returns its id (AS-01). */
    Long createGroupTask(Long groupId, Long creatorUserId, NewGroupTaskCommand command);

    /** Summaries of the given tasks; soft-deleted and missing tasks are left out. */
    List<TaskSummary> summaries(Collection<Long> taskIds);

    /** Group of a non-deleted group task; empty for personal, deleted or missing tasks (AS-01 reassignment). */
    Optional<Long> findActiveGroupTaskGroupId(Long taskId);

    /** Ids of the non-deleted tasks of a group, any status (assignment list by group). Empty for an unknown group. */
    List<Long> groupTaskIds(Long groupId);

    /**
     * Sets the status of a non-deleted group task (AS-03, D17). The caller (assignment module) has already checked
     * that the user may do so; this method only checks the task itself and joins the caller's transaction.
     *
     * @throws group16.webapp.common.exception.AppException RESOURCE_NOT_FOUND for a personal, deleted or missing
     *                                                      task; DATA_CONFLICT if the task is CANCELLED;
     *                                                      STALE_VERSION if {@code expectedVersion} is not current
     */
    TaskSummary changeGroupTaskStatus(Long taskId, TaskStatus status, Integer expectedVersion);

    /**
     * Last rank of the lock order (after group, assignment, owner schedule lock, proposal and session rows): loads the
     * non-deleted group task FOR UPDATE and returns its summary. The caller already
     * holds the group (SHARE), assignment and, where it takes them, the owner and proposal locks. Default body only so
     * existing test stand-ins compile.
     *
     * @throws group16.webapp.common.exception.AppException RESOURCE_NOT_FOUND for a personal, deleted or missing task
     */
    default TaskSummary lockGroupTask(Long taskId) {
        throw new UnsupportedOperationException("lockGroupTask");
    }

    /**
     * Moves a non-deleted group task from one of {@code allowedFrom} to {@code to} under the row lock (WP-4 complete,
     * reopen, cancel and the new-attempt reset). {@code expectedVersion} may be null for system transitions.
     *
     * @throws group16.webapp.common.exception.AppException RESOURCE_NOT_FOUND for a personal, deleted or missing
     *                                                      task; DATA_CONFLICT if the current status is not allowed;
     *                                                      STALE_VERSION if {@code expectedVersion} is not current
     */
    default TaskSummary transitionGroupTask(Long taskId, Set<TaskStatus> allowedFrom, TaskStatus to,
                                            Integer expectedVersion) {
        throw new UnsupportedOperationException("transitionGroupTask");
    }

    /**
     * WP-5: replaces the editable content of a non-deleted group task under the task row lock (last rank of the lock
     * order; the caller holds the group, assignment and owner locks). Validates and normalizes the content, compares
     * {@code expectedVersion} with the locked row and writes nothing when the normalized content is unchanged.
     *
     * @throws group16.webapp.common.exception.AppException RESOURCE_NOT_FOUND for a personal, deleted or missing task;
     *                                                      DATA_CONFLICT for a COMPLETED or CANCELLED task;
     *                                                      STALE_VERSION if {@code expectedVersion} is not current;
     *                                                      INVALID_INPUT with fieldErrors for invalid content
     */
    default GroupTaskUpdateResult updateGroupTask(Long taskId, GroupTaskUpdateCommand command) {
        throw new UnsupportedOperationException("updateGroupTask");
    }

    /** Summaries of the user's non-deleted personal tasks ({@code groupId == null}) for dashboard aggregation (BR-15). */
    List<TaskSummary> personalTaskSummaries(Long userId);

    /**
     * Non-deleted tasks of a group, any status, paged (WP-2b). The caller has already checked membership. Default
     * body only so existing test stand-ins of this interface keep compiling; {@code TaskService} overrides it.
     */
    default Page<GroupTaskView> groupTasks(Long groupId, Pageable pageable) {
        return Page.empty(pageable);
    }

    /**
     * {@link #groupTasks(Long, Pageable)} restricted to one status; a null {@code status} means every status. The
     * filter applies before pagination and uses the same task scope as {@link #groupStatusCounts}.
     */
    default Page<GroupTaskView> groupTasks(Long groupId, TaskStatus status, Pageable pageable) {
        return status == null ? groupTasks(groupId, pageable) : Page.empty(pageable);
    }

    /**
     * Non-deleted task with this id in this group; empty for a personal, deleted, missing or other-group task.
     * Default body for the same reason as {@link #groupTasks}.
     */
    default Optional<GroupTaskView> groupTask(Long groupId, Long taskId) {
        return Optional.empty();
    }

    /** Row of a task as the deadline reminder job rechecks it under the row lock (WP-6b). */
    record DeadlineState(Long taskId, Long ownerUserId, Long groupId, String title, Instant deadline,
                         int deadlineRevision, TaskStatus status) {
    }

    /**
     * WP-6b, last rank of the lock order: the non-deleted task (personal or group) read FOR SHARE and re-read after
     * the lock, so a deadline, status or delete that committed while this call waited is visible. Empty for a
     * missing or deleted task. The caller already holds the group and assignment locks of a group task. Must run
     * inside the caller's transaction.
     */
    default Optional<DeadlineState> lockDeadlineState(Long taskId) {
        throw new UnsupportedOperationException("lockDeadlineState");
    }

    /** WP-6a: task count per status of a group's non-deleted tasks; statuses without a task are absent. */
    default Map<TaskStatus, Long> groupStatusCounts(Long groupId) {
        return Map.of();
    }
}
