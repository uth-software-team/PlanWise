package group16.webapp.modules.schedule.dto;

import group16.webapp.modules.schedule.api.SessionSource;
import group16.webapp.modules.schedule.api.SessionStatus;

import java.time.Instant;
import java.util.List;

/**
 * Result of a manual save. {@code warnings} are advisory (the session was saved as sent). {@code remainingAutoMinutes}
 * is what automatic scheduling may still place for the task: never negative, and the task's own estimate is never
 * changed by a manual session that is longer than what was left.
 */
public record ManualSessionResponse(
        SessionView session,
        List<SessionWarning> warnings,
        int remainingAutoMinutes
) {

    /** One committed session. {@code assignmentId} is the provenance of a group-task session (null: personal). */
    public record SessionView(
            Long sessionId,
            Long taskId,
            String taskTitle,
            Instant startAt,
            Instant endAt,
            SessionStatus status,
            int version,
            SessionSource source,
            boolean manualIntent,
            Long assignmentId
    ) {
    }
}
