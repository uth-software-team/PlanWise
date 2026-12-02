package group16.webapp.modules.dashboard;

import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.dashboard.dto.DashboardSummaryResponse;
import group16.webapp.modules.dashboard.service.DashboardService;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.api.TaskSummary;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DashboardServiceTests {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-01T10:00:00Z");

    private TaskApi taskApi;
    private AssignmentApi assignmentApi;
    private DashboardService service;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        taskApi = mock(TaskApi.class);
        assignmentApi = mock(AssignmentApi.class);
        ObjectProvider<AssignmentApi> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(assignmentApi);

        Clock fixedClock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        service = new DashboardService(taskApi, provider, fixedClock);
    }

    @Test
    void aggregatesPersonalAndAcceptedGroupTasksDeduplicatedByTaskId() {
        TaskSummary personalTodoDueSoon = new TaskSummary(
                1L, null, "Personal due soon", FIXED_NOW.plus(Duration.ofHours(6)), TaskPriority.HIGH, TaskStatus.TODO, 0);
        TaskSummary personalInProgressOverdue = new TaskSummary(
                2L, null, "Personal overdue", FIXED_NOW.minus(Duration.ofMinutes(1)), TaskPriority.URGENT, TaskStatus.IN_PROGRESS, 0);
        TaskSummary personalCompletedPastDeadline = new TaskSummary(
                3L, null, "Personal done", FIXED_NOW.minus(Duration.ofDays(2)), TaskPriority.MEDIUM, TaskStatus.COMPLETED, 0);
        TaskSummary personalCancelledPastDeadline = new TaskSummary(
                4L, null, "Personal cancelled", FIXED_NOW.minus(Duration.ofDays(1)), TaskPriority.LOW, TaskStatus.CANCELLED, 0);

        TaskSummary groupInProgressFuture = new TaskSummary(
                10L, 99L, "Group task", FIXED_NOW.plus(Duration.ofDays(3)), TaskPriority.HIGH, TaskStatus.IN_PROGRESS, 0);

        when(taskApi.personalTaskSummaries(7L)).thenReturn(List.of(
                personalTodoDueSoon,
                personalInProgressOverdue,
                personalCompletedPastDeadline,
                personalCancelledPastDeadline
        ));
        when(assignmentApi.acceptedTaskIds(7L)).thenReturn(Set.of(10L));
        when(taskApi.summaries(Set.of(10L))).thenReturn(List.of(groupInProgressFuture, groupInProgressFuture));

        DashboardSummaryResponse summary = service.getSummary(7L);

        assertThat(summary.total()).isEqualTo(5);
        assertThat(summary.completed()).isEqualTo(1);
        assertThat(summary.inProgress()).isEqualTo(2);
        assertThat(summary.overdue()).isEqualTo(1);
        assertThat(summary.dueSoon()).isEqualTo(1);
    }

    @Test
    void dueSoonIsUpcomingOnlyWithExactBoundariesAtAFixedClock() {
        TaskSummary justOverdue = t(1L, FIXED_NOW.minusNanos(1));
        TaskSummary exactlyNow = t(2L, FIXED_NOW);
        TaskSummary justAfterNow = t(3L, FIXED_NOW.plusNanos(1));
        TaskSummary at24h = t(4L, FIXED_NOW.plus(Duration.ofHours(24)));
        TaskSummary after24h = t(5L, FIXED_NOW.plus(Duration.ofHours(24)).plusNanos(1));
        TaskSummary noDeadline = t(6L, null);

        when(taskApi.personalTaskSummaries(5L)).thenReturn(
                List.of(justOverdue, exactlyNow, justAfterNow, at24h, after24h, noDeadline));
        when(assignmentApi.acceptedTaskIds(5L)).thenReturn(Set.of());

        DashboardSummaryResponse summary = service.getSummary(5L);

        assertThat(summary.total()).isEqualTo(6);
        assertThat(summary.overdue()).as("only before now").isEqualTo(1);
        // now + 1ns and now + 24h are upcoming; exactly now is open but in neither bucket; beyond 24h is not.
        assertThat(summary.dueSoon()).isEqualTo(2);
    }

    @Test
    void aTaskDueExactlyNowIsStillOpenAndCountedInNeitherBucket() {
        TaskSummary exactlyNow = new TaskSummary(
                1L, null, "Due now", FIXED_NOW, TaskPriority.HIGH, TaskStatus.IN_PROGRESS, 0);
        when(taskApi.personalTaskSummaries(5L)).thenReturn(List.of(exactlyNow));
        when(assignmentApi.acceptedTaskIds(5L)).thenReturn(Set.of());

        DashboardSummaryResponse summary = service.getSummary(5L);

        assertThat(summary.total()).isEqualTo(1);
        assertThat(summary.inProgress()).isEqualTo(1);
        assertThat(summary.completed()).isZero();
        assertThat(summary.overdue()).isZero();
        assertThat(summary.dueSoon()).isZero();
    }

    private static TaskSummary t(long id, Instant deadline) {
        return new TaskSummary(id, null, "Task " + id, deadline, TaskPriority.MEDIUM, TaskStatus.TODO, 0);
    }
}
