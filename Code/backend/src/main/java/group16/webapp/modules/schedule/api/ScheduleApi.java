package group16.webapp.modules.schedule.api;

import java.time.Instant;
import java.util.List;

/** Public contract of the schedule module for other modules (CG-06; used by CAL-01 and GR-04). Implemented in SC-07. */
public interface ScheduleApi {

    /**
     * The user's CONFIRMED and COMPLETED sessions overlapping {@code [start, end)} (half-open: a session ending
     * exactly at {@code start} is excluded). PROPOSED and CANCELLED sessions are never returned.
     */
    List<ScheduledSession> committedSessions(Long userId, Instant start, Instant end);

    /** Outcome of {@link #invalidateForEndedAssignment}. */
    record SessionInvalidation(int cancelled, int legacyCancelled, int legacySkipped) {
        public static SessionInvalidation none() {
            return new SessionInvalidation(0, 0, 0);
        }
    }

    /**
     * WP-3/WP-4: the assignment lost scheduling eligibility (ended, task completed or cancelled). Runs in the caller's
     * transaction, after the caller holds the group and assignment locks (lock order: group, assignment, proposal,
     * task, session). Cancels the sessions of {@code assignmentId} that have not ended at {@code now} (future and
     * in progress, {@code end_at > now}), keeping their original times and recording {@code reason}; sessions that
     * ended at or before {@code now} (COMPLETED and never-completed CONFIRMED) are kept. A PROPOSED batch of the
     * owner that contains an affected session is cancelled as a whole.
     *
     * <p>Legacy rows (no {@code assignment_id}) of the same owner and task are cancelled only when
     * {@code legacyScopeVerifiable}, i.e. the caller proved under its locks that the owner has exactly one
     * assignment row for the task, so the scope is certain; their assignment_id stays NULL. Otherwise they are left
     * intact and counted in {@code legacySkipped}.
     */
    default SessionInvalidation invalidateForEndedAssignment(Long assignmentId, Long taskId, Long ownerUserId,
                                                             boolean legacyScopeVerifiable, Instant now,
                                                             String reason) {
        return SessionInvalidation.none();
    }

    /** Minutes of the COMPLETED sessions generated for the assignment (completed minutes of that assignment only). */
    default int completedMinutes(Long assignmentId) {
        return 0;
    }
}
