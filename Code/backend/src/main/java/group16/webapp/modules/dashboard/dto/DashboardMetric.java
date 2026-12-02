package group16.webapp.modules.dashboard.dto;

import group16.webapp.common.util.DeadlineClassifier;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.api.TaskSummary;

import java.time.Instant;

/**
 * The single definition of every personal dashboard metric (BR-15). Both {@code GET /v1/dashboard/summary} and
 * {@code GET /v1/dashboard/tasks} count with {@link #matches}, so a list total can never differ from its summary
 * number. TOTAL counts every selected task; COMPLETED and IN_PROGRESS are by status; DUE_SOON and OVERDUE apply to
 * open tasks only (TODO, IN_PROGRESS) through {@link DeadlineClassifier}: OVERDUE is {@code deadline < now}, DUE_SOON is
 * {@code now < deadline <= now + 24h}, and a task due exactly now is in neither.
 */
public enum DashboardMetric {
    TOTAL,
    COMPLETED,
    IN_PROGRESS,
    DUE_SOON,
    OVERDUE;

    public boolean matches(TaskSummary task, Instant now) {
        TaskStatus status = task.status();
        return switch (this) {
            case TOTAL -> true;
            case COMPLETED -> status == TaskStatus.COMPLETED;
            case IN_PROGRESS -> status == TaskStatus.IN_PROGRESS;
            case DUE_SOON -> isOpen(status)
                    && DeadlineClassifier.classify(task.deadline(), now) == DeadlineClassifier.Phase.UPCOMING;
            case OVERDUE -> isOpen(status)
                    && DeadlineClassifier.classify(task.deadline(), now) == DeadlineClassifier.Phase.OVERDUE;
        };
    }

    private static boolean isOpen(TaskStatus status) {
        return status != TaskStatus.COMPLETED && status != TaskStatus.CANCELLED;
    }
}
