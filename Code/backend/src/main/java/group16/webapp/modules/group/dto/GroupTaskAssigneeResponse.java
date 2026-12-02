package group16.webapp.modules.group.dto;

import group16.webapp.modules.assignment.api.AssignmentStatus;

/** Public summary of the effective assignee of a group task: no email, reason or history. */
public record GroupTaskAssigneeResponse(
        Long userId,
        String displayName,
        AssignmentStatus assignmentStatus
) {
}
