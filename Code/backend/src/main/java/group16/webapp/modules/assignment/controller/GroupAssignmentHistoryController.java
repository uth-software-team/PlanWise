package group16.webapp.modules.assignment.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.assignment.dto.AssignmentHistoryItemResponse;
import group16.webapp.modules.assignment.service.AssignmentHistoryService;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** WP-6a: the assignment history of one group, for its current LEADER only. */
@RestController
@RequestMapping("/v1/groups/{groupId}/assignment-history")
public class GroupAssignmentHistoryController {

    private final AssignmentHistoryService historyService;

    public GroupAssignmentHistoryController(AssignmentHistoryService historyService) {
        this.historyService = historyService;
    }

    /**
     * Current ACTIVE LEADER only (403 for a former Leader, a member, a former member or an outsider; 404 for a missing
     * group). Newest first, paged in a stable order.
     */
    @GetMapping
    public ApiResponse<PageResponse<AssignmentHistoryItemResponse>> groupHistory(
            @PathVariable Long groupId,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ApiResponse.ok(historyService.groupHistory(SecurityUtils.requireCurrentUserId(), groupId, page, size));
    }
}
