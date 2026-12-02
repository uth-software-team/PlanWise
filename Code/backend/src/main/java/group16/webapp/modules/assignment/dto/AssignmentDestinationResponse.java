package group16.webapp.modules.assignment.dto;

/**
 * Where an assignment lives, for the current LEADER only (TASK_ASSIGNMENT notification navigation): the group and
 * the task of the assignment. Nothing else is returned: no reasons, history, assignee or budget.
 */
public record AssignmentDestinationResponse(
        Long groupId,
        Long taskId
) {
}
