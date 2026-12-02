package group16.webapp.modules.schedule.dto;

import group16.webapp.modules.schedule.api.ConflictCause;
import group16.webapp.modules.schedule.api.ConflictStatus;
import group16.webapp.modules.schedule.api.SessionStatus;

import java.time.Instant;

/**
 * One conflict occurrence of the caller (GET /v1/schedules/conflicts/{id}). A RESOLVED conflict stays readable after
 * its session left the Calendar (cancelled or completed): the session times are read from the session row, the task
 * title from the task module ({@code taskTitle} is null when the task was deleted).
 */
public record ScheduleConflictResponse(
        Long id,
        ConflictStatus status,
        String reasonCode,
        ConflictCause cause,
        Long sessionId,
        Long taskId,
        String taskTitle,
        Instant sessionStartAt,
        Instant sessionEndAt,
        SessionStatus sessionStatus,
        Instant detectedAt,
        Instant resolvedAt
) {
}
