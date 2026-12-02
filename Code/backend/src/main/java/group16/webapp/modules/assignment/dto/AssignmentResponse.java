package group16.webapp.modules.assignment.dto;

import group16.webapp.modules.assignment.api.AssignmentStatus;

import java.time.Instant;

/**
 * Assignment as returned by every /v1/assignments endpoint (design doc AssignmentDTO). The lifecycle fields
 * ({@code budgetMinutes}, {@code endedAt}, {@code endedReasonCode}, {@code endedReasonText}) are visible only to
 * the two people these endpoints already serve: the assignee (inbox) and the current LEADER (group list). They are
 * null while the assignment is open; {@code endedAt} is also null for rows ended before the exact time was recorded.
 */
public record AssignmentResponse(
        Long id,
        AssignmentStatus assignmentStatus,
        Long assigneeUserId,
        Long assignedByUserId,
        String declineReason,
        Instant respondedAt,
        Instant createdAt,
        AssignmentTaskSummary task,
        Integer budgetMinutes,
        Instant endedAt,
        String endedReasonCode,
        String endedReasonText
) {
}
