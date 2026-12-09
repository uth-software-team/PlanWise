package group16.webapp.modules.group.dto;

import group16.webapp.modules.task.api.ReferenceLink;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskProgressView;
import group16.webapp.modules.task.api.TaskStatus;

import java.time.Instant;
import java.util.List;

/**
 * Group task detail (WP-2b, WP-5), readable by every ACTIVE member of the group, whatever the state of their
 * assignment (a PENDING assignee reads the content before accepting). {@code taskVersion} is what the editor sends
 * back in PUT and the assignee sends back in Accept. {@code reassign} is for the current LEADER only (null for any
 * other member): what a reassignment of this task needs, computed by the policy the mutation validates with. Task
 * hierarchy (PR-T04): {@code parentTaskId} null = root; {@code progress} null = leaf (no live child).
 */
public record GroupTaskDetailResponse(
        Long id,
        String title,
        String description,
        Instant deadline,
        TaskPriority priority,
        TaskStatus status,
        Integer estimatedDurationMinutes,
        GroupTaskAssigneeResponse assignee,
        Integer taskVersion,
        TaskCategory category,
        String categoryOtherLabel,
        List<ReferenceLink> referenceLinks,
        Reassign reassign,
        Long parentTaskId,
        TaskProgressView progress
) {

    /**
     * Leader-only reassign requirement: {@code remainingMinutes} is required when {@code required}, between
     * {@code remainingMinutesMin} and {@code remainingMinutesMax}; otherwise it must be omitted.
     */
    public record Reassign(boolean required, int remainingMinutesMin, int remainingMinutesMax) {
    }
}
