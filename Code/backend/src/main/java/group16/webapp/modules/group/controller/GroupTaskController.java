package group16.webapp.modules.group.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.group.dto.GroupTaskDetailResponse;
import group16.webapp.modules.group.dto.GroupTaskResponse;
import group16.webapp.modules.group.service.GroupTaskReadService;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * WP-2b read-only group tasks. ACTIVE members only: 403 for an outsider or former member, 404 for a missing group,
 * and (detail) 404 for a missing, deleted, personal or other-group task. Create/edit/reassign are out of scope.
 */
@RestController
@RequestMapping("/v1/groups/{groupId}/tasks")
public class GroupTaskController {

    private final GroupTaskReadService readService;

    public GroupTaskController(GroupTaskReadService readService) {
        this.readService = readService;
    }

    @GetMapping
    public ApiResponse<PageResponse<GroupTaskResponse>> listTasks(
            @PathVariable Long groupId,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ApiResponse.ok(readService.listTasks(SecurityUtils.requireCurrentUserId(), groupId, page, size));
    }

    @GetMapping("/{taskId}")
    public ApiResponse<GroupTaskDetailResponse> getTask(@PathVariable Long groupId, @PathVariable Long taskId) {
        return ApiResponse.ok(readService.getTask(SecurityUtils.requireCurrentUserId(), groupId, taskId));
    }
}
