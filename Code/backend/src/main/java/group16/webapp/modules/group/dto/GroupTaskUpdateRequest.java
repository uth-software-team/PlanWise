package group16.webapp.modules.group.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonSetter;
import group16.webapp.modules.task.api.ReferenceLink;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskLimits;
import group16.webapp.modules.task.api.TaskPriority;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;

/**
 * Body of {@code PUT /v1/groups/{groupId}/tasks/{taskId}} (WP-5): the full replacement of a Group Task's editable
 * content, sent by the current LEADER. {@code taskVersion} is the version the editor loaded.
 *
 * <ul>
 *   <li>{@code deadline} must be present: an explicit {@code null} clears the deadline, an omitted field is 400
 *       {@code INVALID_INPUT} ({@code fieldErrors.deadline}).</li>
 *   <li>{@code categoryOtherLabel}: required (nonblank, at most 80 characters) for OTHER when creating or switching
 *       to OTHER; absent or {@code null} is accepted for a category other than OTHER (the stored label is cleared)
 *       and for a legacy OTHER task that has no label; a label for any other category is 400.</li>
 *   <li>{@code referenceLinks} is the complete ordered set (at most 10; an empty list clears it).</li>
 *   <li>{@code description} at most 5000 characters when it changes; an unchanged legacy text is kept as it is.</li>
 * </ul>
 */
public class GroupTaskUpdateRequest {

    @NotNull
    @PositiveOrZero
    @Schema(description = "Task version the editor loaded; 409 STALE_VERSION if it is not current")
    private Integer taskVersion;

    @NotBlank
    @Size(max = 255)
    private String title;

    @NotNull
    @Schema(description = "May be empty; at most 5000 characters when it changes")
    private String description;

    @Schema(description = "Required field; null clears the deadline", nullable = true)
    private Instant deadline;

    @JsonIgnore
    private boolean deadlinePresent;

    @NotNull
    private TaskPriority priority;

    @NotNull
    private TaskCategory category;

    @Schema(description = "At most 80 characters; see the class description", nullable = true)
    private String categoryOtherLabel;

    @NotNull
    @Positive
    @Max(TaskLimits.ESTIMATED_DURATION_MAX_MINUTES)
    private Integer estimatedDurationMinutes;

    @NotNull
    @Schema(description = "Complete ordered set of links, at most 10; [] clears it")
    private List<ReferenceLink> referenceLinks;

    public Integer getTaskVersion() {
        return taskVersion;
    }

    public void setTaskVersion(Integer taskVersion) {
        this.taskVersion = taskVersion;
    }

    public String getTitle() {
        return title;
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public String getDescription() {
        return description;
    }

    public void setDescription(String description) {
        this.description = description;
    }

    public Instant getDeadline() {
        return deadline;
    }

    /** Called for an explicit {@code null} too, which is how "present" is told from "omitted". */
    @JsonSetter("deadline")
    public void setDeadline(Instant deadline) {
        this.deadline = deadline;
        this.deadlinePresent = true;
    }

    @JsonIgnore
    @Schema(hidden = true)
    public boolean isDeadlinePresent() {
        return deadlinePresent;
    }

    public TaskPriority getPriority() {
        return priority;
    }

    public void setPriority(TaskPriority priority) {
        this.priority = priority;
    }

    public TaskCategory getCategory() {
        return category;
    }

    public void setCategory(TaskCategory category) {
        this.category = category;
    }

    public String getCategoryOtherLabel() {
        return categoryOtherLabel;
    }

    public void setCategoryOtherLabel(String categoryOtherLabel) {
        this.categoryOtherLabel = categoryOtherLabel;
    }

    public Integer getEstimatedDurationMinutes() {
        return estimatedDurationMinutes;
    }

    public void setEstimatedDurationMinutes(Integer estimatedDurationMinutes) {
        this.estimatedDurationMinutes = estimatedDurationMinutes;
    }

    public List<ReferenceLink> getReferenceLinks() {
        return referenceLinks;
    }

    public void setReferenceLinks(List<ReferenceLink> referenceLinks) {
        this.referenceLinks = referenceLinks;
    }
}
