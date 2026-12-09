package group16.webapp.modules.group.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.group.dto.GroupTaskDetailResponse;
import group16.webapp.modules.group.dto.GroupTaskResponse;
import group16.webapp.modules.group.dto.GroupTaskUpdateRequest;
import group16.webapp.modules.group.service.GroupTaskReadService;
import group16.webapp.modules.group.service.GroupTaskUpdateService;
import group16.webapp.modules.task.api.TaskStatus;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * WP-2b read-only group tasks. ACTIVE members only: 403 for an outsider or former member, 404 for a missing group,
 * and (detail) 404 for a missing, deleted, personal or other-group task. Edit (PUT, Leader only) is WP-5; create and reassign go through the assignment module.
 */
@RestController
@RequestMapping("/v1/groups/{groupId}/tasks")
public class GroupTaskController {

    private final GroupTaskReadService readService;
    private final GroupTaskUpdateService updateService;

    public GroupTaskController(GroupTaskReadService readService, GroupTaskUpdateService updateService) {
        this.readService = readService;
        this.updateService = updateService;
    }

    /**
     * WP-5 Leader-only, versioned update (full replacement). Verifies the current LEADER of the URL group and that
     * the task belongs to it. {@code taskVersion} stale: 409 STALE_VERSION; {@code deadline} omitted: 400
     * INVALID_INPUT (null clears it). A COMPLETED or CANCELLED task is 409 DATA_CONFLICT. Unchanged normalized content
     * is a 200 no-op: no new version, no notification.
     */
    @PutMapping("/{taskId}")
    public ApiResponse<GroupTaskDetailResponse> updateTask(@PathVariable Long groupId, @PathVariable Long taskId,
                                                           @Valid @RequestBody GroupTaskUpdateRequest request) {
        return ApiResponse.ok(updateService.update(SecurityUtils.requireCurrentUserId(), groupId, taskId, request));
    }

    /**
     * Optional {@code status} narrows the list to one TaskStatus (dashboard drill-down); omitted lists all. Task
     * hierarchy (PR-T04): {@code parentTaskId} = direct children of that task, {@code rootOnly} = tasks without a
     * parent (not both: 400).
     */
    @GetMapping
    public ApiResponse<PageResponse<GroupTaskResponse>> listTasks(
            @PathVariable Long groupId,
            @RequestParam(required = false) TaskStatus status,
            @RequestParam(required = false) Long parentTaskId,
            @RequestParam(defaultValue = "false") boolean rootOnly,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ApiResponse.ok(readService.listTasks(SecurityUtils.requireCurrentUserId(), groupId, status,
                parentTaskId, rootOnly, page, size));
    }

    @GetMapping("/{taskId}")
    public ApiResponse<GroupTaskDetailResponse> getTask(@PathVariable Long groupId, @PathVariable Long taskId) {
        return ApiResponse.ok(readService.getTask(SecurityUtils.requireCurrentUserId(), groupId, taskId));
    }
}
