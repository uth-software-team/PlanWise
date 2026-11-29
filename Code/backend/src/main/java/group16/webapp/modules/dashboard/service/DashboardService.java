package group16.webapp.modules.dashboard.service;

import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.dashboard.dto.DashboardSummaryResponse;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.api.TaskSummary;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

@Service
public class DashboardService {

    static final Duration DUE_SOON_WINDOW = Duration.ofHours(24);

    private final TaskApi taskApi;
    private final ObjectProvider<AssignmentApi> assignmentApiProvider;
    private final Clock clock;

    @Autowired
    public DashboardService(TaskApi taskApi, ObjectProvider<AssignmentApi> assignmentApiProvider) {
        this(taskApi, assignmentApiProvider, Clock.systemUTC());
    }

    public DashboardService(TaskApi taskApi, ObjectProvider<AssignmentApi> assignmentApiProvider, Clock clock) {
        this.taskApi = taskApi;
        this.assignmentApiProvider = assignmentApiProvider;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public DashboardSummaryResponse getSummary(Long userId) {
        // BR-15: deduplicate by taskId across personal tasks and accepted group tasks.
        Map<Long, TaskSummary> uniqueTasks = new LinkedHashMap<>();

        for (TaskSummary task : taskApi.personalTaskSummaries(userId)) {
            if (task.taskId() != null) {
                uniqueTasks.putIfAbsent(task.taskId(), task);
            }
        }

        AssignmentApi assignmentApi = assignmentApiProvider.getIfAvailable();
        if (assignmentApi != null) {
            Set<Long> acceptedIds = assignmentApi.acceptedTaskIds(userId);
            if (acceptedIds != null && !acceptedIds.isEmpty()) {
                for (TaskSummary task : taskApi.summaries(acceptedIds)) {
                    if (task.taskId() != null && task.groupId() != null) {
                        uniqueTasks.putIfAbsent(task.taskId(), task);
                    }
                }
            }
        }

        Instant now = Instant.now(clock);
        Instant dueSoonCutoff = now.plus(DUE_SOON_WINDOW);

        int completed = 0;
        int inProgress = 0;
        int overdue = 0;
        int dueSoon = 0;

        for (TaskSummary task : uniqueTasks.values()) {
            TaskStatus status = task.status();
            if (status == TaskStatus.COMPLETED) {
                completed++;
                continue;
            }
            if (status == TaskStatus.CANCELLED) {
                continue;
            }
            if (status == TaskStatus.IN_PROGRESS) {
                inProgress++;
            }

            Instant deadline = task.deadline();
            if (deadline != null) {
                if (deadline.isBefore(now)) {
                    overdue++;
                } else if (!deadline.isAfter(dueSoonCutoff)) {
                    dueSoon++;
                }
            }
        }

        return new DashboardSummaryResponse(
                uniqueTasks.size(),
                completed,
                inProgress,
                overdue,
                dueSoon
        );
    }
}