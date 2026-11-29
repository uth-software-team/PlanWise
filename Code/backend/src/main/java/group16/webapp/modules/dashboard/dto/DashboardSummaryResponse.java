package group16.webapp.modules.dashboard.dto;

/**
 * UC-12 / BR-15 dashboard summary counts across unique personal tasks and accepted group tasks.
 */
public record DashboardSummaryResponse(
        int total,
        int completed,
        int inProgress,
        int overdue,
        int dueSoon
) {
}