package group16.webapp.modules.dashboard.service;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.dashboard.dto.DashboardMetric;
import group16.webapp.modules.dashboard.dto.DashboardSummaryResponse;
import group16.webapp.modules.dashboard.dto.DashboardTaskItemResponse;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskSummary;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
public class DashboardService {

    /** Deadline ascending (no deadline last), then task id: a total order, so pages never overlap or skip. */
    private static final Comparator<TaskSummary> LIST_ORDER = Comparator
            .comparing(TaskSummary::deadline, Comparator.nullsLast(Comparator.<Instant>naturalOrder()))
            .thenComparing(TaskSummary::taskId);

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
        Collection<TaskSummary> tasks = selectTasks(userId);
        Instant now = Instant.now(clock);
        return new DashboardSummaryResponse(
                count(tasks, DashboardMetric.TOTAL, now),
                count(tasks, DashboardMetric.COMPLETED, now),
                count(tasks, DashboardMetric.IN_PROGRESS, now),
                count(tasks, DashboardMetric.OVERDUE, now),
                count(tasks, DashboardMetric.DUE_SOON, now));
    }

    /** The tasks behind one summary number, paged: same selection, deduplication, clock and metric rule. */
    @Transactional(readOnly = true)
    public PageResponse<DashboardTaskItemResponse> getTasks(Long userId, DashboardMetric metric, int page, int size) {
        Instant now = Instant.now(clock);
        List<TaskSummary> matching = selectTasks(userId).stream()
                .filter(t -> metric.matches(t, now))
                .sorted(LIST_ORDER)
                .toList();
        long total = matching.size();
        long from = (long) page * size;
        List<DashboardTaskItemResponse> content = from >= total ? List.of()
                : matching.subList((int) from, (int) Math.min(total, from + size)).stream()
                        .map(t -> new DashboardTaskItemResponse(
                                t.taskId(), t.groupId(), t.title(), t.status(), t.deadline()))
                        .toList();
        int totalPages = (int) ((total + size - 1) / size);
        return new PageResponse<>(content, page, size, total, totalPages, page >= totalPages - 1);
    }

    private static int count(Collection<TaskSummary> tasks, DashboardMetric metric, Instant now) {
        return (int) tasks.stream().filter(t -> metric.matches(t, now)).count();
    }

    /**
     * BR-15: the caller's own personal tasks plus group tasks of ACCEPTED, still eligible assignments (the
     * Assignment API applies D18 and the WP-4 admission rule), deduplicated by task id, leaf tasks only (Q6: a task
     * with a non-deleted child is a parent and is left out, so the summary and the drill-down list never count a
     * parent and its children twice). Visibility is rechecked per
     * request through the Task and Assignment APIs; nothing is cached.
     */
    private Collection<TaskSummary> selectTasks(Long userId) {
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
        // Q6: leaf tasks only. A parent's progress comes from its children, which are counted themselves.
        uniqueTasks.keySet().removeAll(taskApi.parentTaskIds(uniqueTasks.keySet()));
        return uniqueTasks.values();
    }
}
