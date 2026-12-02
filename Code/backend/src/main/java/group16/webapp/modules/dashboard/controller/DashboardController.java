package group16.webapp.modules.dashboard.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.dashboard.dto.DashboardMetric;
import group16.webapp.modules.dashboard.dto.DashboardSummaryResponse;
import group16.webapp.modules.dashboard.dto.DashboardTaskItemResponse;
import group16.webapp.modules.dashboard.service.DashboardService;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * UC-12 minimal dashboard summary (DB-01, BR-15) and the task list behind each summary number.
 */
@RestController
@RequestMapping("/v1/dashboard")
public class DashboardController {

    private final DashboardService dashboardService;

    public DashboardController(DashboardService dashboardService) {
        this.dashboardService = dashboardService;
    }

    @GetMapping("/summary")
    public ApiResponse<DashboardSummaryResponse> getSummary() {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(dashboardService.getSummary(userId));
    }

    /**
     * The tasks behind one summary number. Same selection and metric rule as {@code /summary} (shared
     * {@link DashboardMetric}): the caller's own personal tasks and ACCEPTED, eligible group tasks only.
     */
    @GetMapping("/tasks")
    public ApiResponse<PageResponse<DashboardTaskItemResponse>> getTasks(
            @RequestParam DashboardMetric metric,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ApiResponse.ok(dashboardService.getTasks(SecurityUtils.requireCurrentUserId(), metric, page, size));
    }
}
