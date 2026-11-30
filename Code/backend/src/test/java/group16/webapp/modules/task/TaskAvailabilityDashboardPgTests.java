package group16.webapp.modules.task;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.availability.api.RecurrenceType;
import group16.webapp.modules.availability.dto.AvailabilityRuleRequest;
import group16.webapp.modules.availability.dto.FixedEventRequest;
import group16.webapp.modules.availability.service.AvailabilityService;
import group16.webapp.modules.availability.service.CalendarService;
import group16.webapp.modules.availability.service.FixedEventService;
import group16.webapp.modules.dashboard.dto.DashboardSummaryResponse;
import group16.webapp.modules.dashboard.service.DashboardService;
import group16.webapp.modules.task.api.NewGroupTaskCommand;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.dto.TaskCreateRequest;
import group16.webapp.modules.task.dto.TaskStatusRequest;
import group16.webapp.modules.task.dto.TaskUpdateRequest;
import group16.webapp.modules.task.service.TaskService;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * End-to-end PostgreSQL 16 integration tests for TV3 services:
 * Task lifecycle + optimistic locking + soft delete, Availability/FixedEvent/Calendar DST expansion,
 * and Dashboard BR-15 aggregation across real tasks and task_assignments tables.
 */
@Transactional
class TaskAvailabilityDashboardPgTests extends PostgresContainerTest {

    @Autowired
    private TaskService taskService;

    @Autowired
    private AvailabilityService availabilityService;

    @Autowired
    private FixedEventService fixedEventService;

    @Autowired
    private CalendarService calendarService;

    @Autowired
    private DashboardService dashboardService;

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    void taskLifecycleOptimisticLockingAndSoftDeleteOnPostgres() {
        long ownerId = insertUser("pg-tv3-owner@example.com", "Asia/Ho_Chi_Minh");
        long strangerId = insertUser("pg-tv3-stranger@example.com", "Asia/Ho_Chi_Minh");

        var created = taskService.createTask(ownerId, new TaskCreateRequest(
                "PG Task", "Notes", Instant.now().plus(Duration.ofDays(2)),
                TaskPriority.HIGH, TaskCategory.PROJECT, 90));
        assertThat(created.version()).isZero();

        var updated = taskService.updateTask(ownerId, created.id(), new TaskUpdateRequest(
                "PG Task v2", "Updated", created.deadline(),
                TaskPriority.URGENT, TaskCategory.PROJECT, 120, 30, 0));
        assertThat(updated.version()).isEqualTo(1);

        // Stale version rejected with 409 STALE_VERSION
        assertThatThrownBy(() -> taskService.changeStatus(ownerId, created.id(),
                new TaskStatusRequest(TaskStatus.IN_PROGRESS, 0)))
                .isInstanceOf(AppException.class)
                .extracting(e -> ((AppException) e).getErrorCode())
                .isEqualTo(ErrorCode.STALE_VERSION);

        // Other user gets 404 RESOURCE_NOT_FOUND
        assertThatThrownBy(() -> taskService.getTask(strangerId, created.id()))
                .isInstanceOf(AppException.class)
                .extracting(e -> ((AppException) e).getErrorCode())
                .isEqualTo(ErrorCode.RESOURCE_NOT_FOUND);

        // Soft delete hides from list/get while retaining row with deleted_at in Postgres
        taskService.deleteTask(ownerId, created.id());
        assertThat(taskService.listTasks(ownerId, null, null, null, null, 0, 20).content()).isEmpty();
        Instant deletedAt = jdbc.queryForObject("SELECT deleted_at FROM tasks WHERE id = ?", Instant.class, created.id());
        assertThat(deletedAt).isNotNull();
    }

    @Test
    void availabilityFixedEventsAndCalendarExpandDstCorrectlyOnPostgres() {
        // US DST spring-forward date: 2026-03-08 (clocks jump 02:00 -> 03:00 in America/New_York)
        long userId = insertUser("pg-tv3-dst@example.com", "America/New_York");

        availabilityService.createRule(userId, new AvailabilityRuleRequest(
                7, LocalTime.of(9, 0), LocalTime.of(12, 0), true));

        fixedEventService.createFixedEvent(userId, new FixedEventRequest(
                "Sunday sync", null, RecurrenceType.WEEKLY,
                7, LocalTime.of(10, 0), LocalTime.of(11, 0),
                null, null, LocalDate.of(2026, 3, 1), LocalDate.of(2026, 3, 15)));

        Instant start = Instant.parse("2026-03-08T05:00:00Z");
        Instant end = Instant.parse("2026-03-09T04:00:00Z");

        var available = availabilityService.availableIntervals(userId, start, end);
        assertThat(available).hasSize(1);
        // After DST spring forward, 09:00 EDT == 13:00Z
        assertThat(available.get(0).start()).isEqualTo(Instant.parse("2026-03-08T13:00:00Z"));
        assertThat(available.get(0).end()).isEqualTo(Instant.parse("2026-03-08T16:00:00Z"));

        var calendar = calendarService.getCalendar(userId, start, end);
        assertThat(calendar.timezone()).isEqualTo("America/New_York");
        assertThat(calendar.fixedEvents()).hasSize(1);
        assertThat(calendar.fixedEvents().get(0).startAt()).isEqualTo(Instant.parse("2026-03-08T14:00:00Z"));
    }

    @Test
    void dashboardSummaryAggregatesPersonalAndAcceptedGroupTasksOnPostgres() {
        long leaderId = insertUser("pg-tv3-leader@example.com", "Asia/Ho_Chi_Minh");
        long memberId = insertUser("pg-tv3-member@example.com", "Asia/Ho_Chi_Minh");
        long groupId = insertGroup("PG Group", leaderId);
        jdbc.update(
                "INSERT INTO group_members (group_id, user_id, role, status, joined_at) VALUES (?, ?, 'LEADER', 'ACTIVE', CURRENT_TIMESTAMP)",
                groupId, leaderId);
        jdbc.update(
                "INSERT INTO group_members (group_id, user_id, role, status, joined_at) VALUES (?, ?, 'MEMBER', 'ACTIVE', CURRENT_TIMESTAMP)",
                groupId, memberId);

        taskService.createTask(memberId, new TaskCreateRequest(
                "Member personal", "", Instant.now().plus(Duration.ofHours(5)),
                TaskPriority.MEDIUM, TaskCategory.STUDY, 45));

        Long acceptedGroupTaskId = taskService.createGroupTask(groupId, leaderId, new NewGroupTaskCommand(
                "Accepted group deliverable", "", Instant.now().minus(Duration.ofHours(2)),
                TaskPriority.HIGH, TaskCategory.PROJECT, 120));

        Long pendingGroupTaskId = taskService.createGroupTask(groupId, leaderId, new NewGroupTaskCommand(
                "Pending group deliverable", "", Instant.now().plus(Duration.ofHours(3)),
                TaskPriority.HIGH, TaskCategory.PROJECT, 60));

        jdbc.update(
                "INSERT INTO task_assignments (task_id, assignee_user_id, assigned_by_user_id, status, responded_at) " +
                        "VALUES (?, ?, ?, 'ACCEPTED', CURRENT_TIMESTAMP)",
                acceptedGroupTaskId, memberId, leaderId);
        jdbc.update(
                "INSERT INTO task_assignments (task_id, assignee_user_id, assigned_by_user_id, status) " +
                        "VALUES (?, ?, ?, 'PENDING')",
                pendingGroupTaskId, memberId, leaderId);

        DashboardSummaryResponse summary = dashboardService.getSummary(memberId);
        assertThat(summary.total()).isEqualTo(2);
        assertThat(summary.overdue()).isEqualTo(1);
        assertThat(summary.dueSoon()).isEqualTo(1);
    }

    private long insertUser(String email, String timezone) {
        Long id = jdbc.queryForObject(
                "INSERT INTO users (email, password_hash, full_name, timezone) VALUES (?, 'x', 'User', ?) RETURNING id",
                Long.class, email, timezone);
        assertThat(id).isNotNull();
        return id;
    }

    private long insertGroup(String name, long creatorId) {
        Long id = jdbc.queryForObject(
                "INSERT INTO team_groups (group_name, description, created_by_user_id) VALUES (?, 'PG test group', ?) RETURNING id",
                Long.class, name, creatorId);
        assertThat(id).isNotNull();
        return id;
    }
}