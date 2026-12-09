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

    /**
     * The personal task was soft-deleted (same transaction, after {@link #lockOwner} and the task row write): its
     * CONFIRMED sessions that have not ended are cancelled with their original times, the owner's open draft is
     * cancelled as a whole when it holds a PROPOSED session of the task, and the conflicts of the cancelled sessions
     * are resolved. Ended and COMPLETED sessions are kept.
     */
    void taskDeleted(Long ownerUserId, Long taskId);

    /**
     * The personal task moved to {@code endStatus} (COMPLETED or CANCELLED) in the same transaction, after
     * {@link #lockOwner} and the task row write: its time is released with the same policy as {@link #taskDeleted}.
     */
    void taskEnded(Long ownerUserId, Long taskId, TaskStatus endStatus);

    /**
     * The personal task got its first live child (task hierarchy Q5, PR-T03) in the same transaction, after
     * {@link #lockOwner} and the child row write: a parent is never worked on directly, so its time is released with
     * the same policy as {@link #taskDeleted}.
     *
     * <p>Lock order: like {@link #taskDeleted} and {@link #taskEnded}, this takes the owner's proposal and the session
     * rows after the caller wrote a task row, which differs from the D17 rank (proposal before task row). It is safe
     * only because the caller already holds the owner lock, which every proposal/session writer of the same owner
     * takes first; a new writer of these rows must take {@link #lockOwner} first too.
     */
    void taskBecameParent(Long ownerUserId, Long taskId);
}
