package group16.webapp.modules.assignment.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import group16.webapp.modules.task.api.ReferenceLink;
import group16.webapp.modules.task.api.TaskLimits;

import java.time.Instant;
import java.util.List;

/**
 * Leader assigns a group task (TV1 decision 2026-11-19): {@code assigneeUserId} plus exactly one of
 * {@code newTask} (first assignment: the service creates one tasks row via TaskApi.createGroupTask) or
 * {@code taskId} (reassignment: the group is derived from the existing task). Any other combination is
 * 400 INVALID_INPUT.
 *
 * <p>{@code remainingMinutes} (reassignment only, positive, at most the task estimate) is required when the task
 * has earlier progress and rejected otherwise. Every failure is 400 INVALID_INPUT with {@code fieldErrors.remainingMinutes}:
 * that key identifies the <em>field</em>, not the specific validation cause (missing, too large, or not allowed);
 * clients must not infer the cause from the key, only from the message text if they show it.
 */
public record AssignmentCreateRequest(
        @NotNull Long assigneeUserId,
        @Valid NewGroupTask newTask,
        Long taskId,
        @Positive Integer remainingMinutes
) {
    /** Without {@code remainingMinutes} (first assignment, or any existing caller of the three-field form). */
    public AssignmentCreateRequest(Long assigneeUserId, NewGroupTask newTask, Long taskId) {
        this(assigneeUserId, newTask, taskId, null);
    }

    @JsonIgnore
    @Schema(hidden = true)
    @AssertTrue(message = "remainingMinutes is only valid together with taskId (reassignment)")
    public boolean isRemainingMinutesOnlyForReassignment() {
        return remainingMinutes == null || taskId != null;
    }


    @JsonIgnore
    @Schema(hidden = true)
    @AssertTrue(message = "Provide exactly one of newTask or taskId")
    public boolean isExactlyOneTaskSource() {
        return (newTask == null) != (taskId == null);
    }

    /**
     * A new group task. priority/category are strings until TK-01 publishes the task enums; the allowed
     * values are the design doc's TaskPriority/TaskCategory and must stay stable.
     */
    public record NewGroupTask(
            @NotNull Long groupId,
            @NotBlank @Size(max = 255) String title,
            String description,
            Instant deadline,
            @NotNull @Pattern(regexp = "LOW|MEDIUM|HIGH|URGENT")
            @Schema(allowableValues = {"LOW", "MEDIUM", "HIGH", "URGENT"}) String priority,
            @NotNull @Pattern(regexp = "STUDY|WORK|PERSONAL|PROJECT|OTHER")
            @Schema(allowableValues = {"STUDY", "WORK", "PERSONAL", "PROJECT", "OTHER"}) String category,
            @NotNull @Positive @Max(TaskLimits.ESTIMATED_DURATION_MAX_MINUTES) Integer estimatedDurationMinutes,
            @Schema(description = "Required, nonblank and at most 80 characters when category is OTHER; "
                    + "not allowed for any other category (400 fieldErrors['newTask.categoryOtherLabel'])")
            String categoryOtherLabel,
            @Schema(description = "Ordered reference links, at most 10 (absolute http(s) URL up to 2048 characters, "
                    + "optional label up to 120); errors are keyed 'newTask.referenceLinks[i].url|label'")
            List<ReferenceLink> referenceLinks,
            @Schema(description = "Task hierarchy (PR-T04): optional parent, a non-deleted task of the same group "
                    + "(else 404); a COMPLETED or CANCELLED parent is 409 PARENT_FROZEN, a too deep tree 409 "
                    + "HIERARCHY_DEPTH_EXCEEDED. The parent's first child cancels the sessions of the "
                    + "parent's assignee that have not ended, in progress included (TASK_BECAME_PARENT). Null or omitted creates a root task.")
            Long parentTaskId
    ) {
        /** Without a label and links: every existing caller. */
        public NewGroupTask(Long groupId, String title, String description, Instant deadline, String priority,
                            String category, Integer estimatedDurationMinutes) {
            this(groupId, title, description, deadline, priority, category, estimatedDurationMinutes, null, null);
        }

        /** A root task (no parent): callers written before PR-T04. */
        public NewGroupTask(Long groupId, String title, String description, Instant deadline, String priority,
                            String category, Integer estimatedDurationMinutes, String categoryOtherLabel,
                            List<ReferenceLink> referenceLinks) {
            this(groupId, title, description, deadline, priority, category, estimatedDurationMinutes,
                    categoryOtherLabel, referenceLinks, null);
        }
    }
}
