package group16.webapp.modules.dashboard.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.dashboard.dto.GroupDashboardResponse;
import group16.webapp.modules.dashboard.service.GroupDashboardService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** WP-6a group dashboard: aggregate data for the ACTIVE members of the group. */
@RestController
@RequestMapping("/v1/groups/{groupId}/dashboard")
public class GroupDashboardController {

    private final GroupDashboardService service;

    public GroupDashboardController(GroupDashboardService service) {
        this.service = service;
    }

    @GetMapping
    public ApiResponse<GroupDashboardResponse> getDashboard(@PathVariable Long groupId) {
        return ApiResponse.ok(service.get(SecurityUtils.requireCurrentUserId(), groupId));
    }
}
