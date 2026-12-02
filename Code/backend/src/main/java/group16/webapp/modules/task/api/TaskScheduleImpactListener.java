package group16.webapp.modules.task.api;

/**
 * Callback of the schedule module for the writers of a personal task's scheduling inputs (WP-5). The task module
 * never calls the schedule module (it depends on the task module), so it reaches it through this interface.
 */
public interface TaskScheduleImpactListener {

    /** Takes the owner's schedule lock; called before the task row is read or written (lock order: owner, task). */
    void lockOwner(Long ownerUserId);

    /** The task's deadline or estimate changed: the owner's committed sessions are validated again (same transaction). */
    void taskInputsChanged(Long ownerUserId, Long taskId);
}
