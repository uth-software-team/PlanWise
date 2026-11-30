package group16.webapp.modules.dashboard;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.modules.task.api.NewGroupTaskCommand;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.dto.TaskCreateRequest;
import group16.webapp.modules.task.dto.TaskStatusRequest;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.modules.task.service.TaskService;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Duration;
import java.time.Instant;

import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DashboardControllerTests extends AuthenticatedMvcTest {

    @Autowired
    private TaskService taskService;

    @Autowired
    private TaskApi taskApi;

    @Autowired
    private TaskRepository taskRepository;

    @Autowired
    private TeamGroupRepository teamGroupRepository;

    @Autowired
    private GroupMemberRepository groupMemberRepository;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void cleanTasksAndAssignments() {
        jdbcTemplate.update("DELETE FROM task_assignments");
        taskRepository.deleteAll();
        groupMemberRepository.deleteAll();
        teamGroupRepository.deleteAll();
    }

    @Test
    void anonymousRequestReturns401() throws Exception {
        callAnonymous(HttpMethod.GET, "/v1/dashboard/summary", null)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
    }

    @Test
    void returnsAggregatedSummaryForCurrentUserOnly() throws Exception {
        Long callerId = userRepository.findByEmail("caller@example.com").orElseThrow().getId();
        User otherUser = userRepository.save(new User("other-dash@example.com", "$2a$10$hash", "Other", null));
        Long otherUserId = otherUser.getId();
        Instant now = Instant.now();

        TeamGroup activeGroup = teamGroupRepository.saveAndFlush(
                new TeamGroup(otherUserId, "Active Dashboard Group", "Active group"));
        Long activeGroupId = activeGroup.getId();
        groupMemberRepository.saveAndFlush(
                new GroupMember(activeGroupId, otherUserId, GroupRole.LEADER, now.minus(Duration.ofDays(1))));
        groupMemberRepository.saveAndFlush(
                new GroupMember(activeGroupId, callerId, GroupRole.MEMBER, now.minus(Duration.ofDays(1))));

        TeamGroup leftGroup = teamGroupRepository.saveAndFlush(
                new TeamGroup(otherUserId, "Left Dashboard Group", "Left group"));
        Long leftGroupId = leftGroup.getId();
        groupMemberRepository.saveAndFlush(
                new GroupMember(leftGroupId, otherUserId, GroupRole.LEADER, now.minus(Duration.ofDays(2))));
        GroupMember leftMembership = new GroupMember(
                leftGroupId, callerId, GroupRole.MEMBER, now.minus(Duration.ofDays(2)));
        leftMembership.deactivate(now.minus(Duration.ofHours(1)));
        groupMemberRepository.saveAndFlush(leftMembership);

        // Personal TODO due soon
        taskService.createTask(callerId, new TaskCreateRequest(
                "Personal due soon", "", now.plus(Duration.ofHours(4)), TaskPriority.HIGH, TaskCategory.STUDY, 60));

        // Personal COMPLETED (past deadline, must not be counted as overdue)
        var doneTask = taskService.createTask(callerId, new TaskCreateRequest(
                "Personal done", "", now.minus(Duration.ofHours(2)), TaskPriority.MEDIUM, TaskCategory.WORK, 30));
        taskService.changeStatus(callerId, doneTask.id(), new TaskStatusRequest(TaskStatus.COMPLETED, doneTask.version()));

        // Personal soft-deleted (must not be counted)
        var deletedTask = taskService.createTask(callerId, new TaskCreateRequest(
                "Deleted task", "", now.plus(Duration.ofHours(2)), TaskPriority.LOW, TaskCategory.OTHER, 15));
        taskService.deleteTask(callerId, deletedTask.id());

        // Another user's task (must not be counted)
        taskService.createTask(otherUserId, new TaskCreateRequest(
                "Other user task", "", now.minus(Duration.ofHours(1)), TaskPriority.URGENT, TaskCategory.WORK, 45));

        // Group task accepted by callerId in an ACTIVE group (overdue + inProgress)
        Long acceptedGroupTaskId = taskApi.createGroupTask(activeGroupId, otherUserId, new NewGroupTaskCommand(
                "Accepted group task", "", now.minus(Duration.ofHours(3)), TaskPriority.URGENT, TaskCategory.PROJECT, 90));
        var groupEntity = taskRepository.findById(acceptedGroupTaskId).orElseThrow();
        groupEntity.setStatus(TaskStatus.IN_PROGRESS);
        taskRepository.saveAndFlush(groupEntity);

        jdbcTemplate.update(
                "INSERT INTO task_assignments (task_id, assignee_user_id, assigned_by_user_id, status, responded_at, created_at, updated_at) " +
                        "VALUES (?, ?, ?, 'ACCEPTED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                acceptedGroupTaskId, callerId, otherUserId);

        // Accepted group task in a group callerId already left (D18: must not be counted)
        Long leftGroupTaskId = taskApi.createGroupTask(leftGroupId, otherUserId, new NewGroupTaskCommand(
                "Left group accepted task", "", now.plus(Duration.ofHours(2)), TaskPriority.HIGH, TaskCategory.PROJECT, 60));
        jdbcTemplate.update(
                "INSERT INTO task_assignments (task_id, assignee_user_id, assigned_by_user_id, status, responded_at, created_at, updated_at) " +
                        "VALUES (?, ?, ?, 'ACCEPTED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                leftGroupTaskId, callerId, otherUserId);

        // Unaccepted (PENDING) group task (must not be counted)
        Long pendingGroupTaskId = taskApi.createGroupTask(activeGroupId, otherUserId, new NewGroupTaskCommand(
                "Pending group task", "", now.plus(Duration.ofHours(5)), TaskPriority.HIGH, TaskCategory.PROJECT, 60));
        jdbcTemplate.update(
                "INSERT INTO task_assignments (task_id, assignee_user_id, assigned_by_user_id, status, created_at, updated_at) " +
                        "VALUES (?, ?, ?, 'PENDING', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                pendingGroupTaskId, callerId, otherUserId);

        callAuthenticated(HttpMethod.GET, "/v1/dashboard/summary", null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.total").value(3))
                .andExpect(jsonPath("$.data.completed").value(1))
                .andExpect(jsonPath("$.data.inProgress").value(1))
                .andExpect(jsonPath("$.data.overdue").value(1))
                .andExpect(jsonPath("$.data.dueSoon").value(1));
    }

    @Test
    void leaderOwnedGroupTaskWithoutAcceptedAssignmentIsExcluded() throws Exception {
        Long callerId = userRepository.findByEmail("caller@example.com").orElseThrow().getId();
        User member = userRepository.save(new User("member-dash@example.com", "$2a$10$hash", "Member", null));
        Instant now = Instant.now();

        TeamGroup group = teamGroupRepository.saveAndFlush(
                new TeamGroup(callerId, "Leader Dashboard Group", "Leader group"));
        Long groupId = group.getId();
        groupMemberRepository.saveAndFlush(
                new GroupMember(groupId, callerId, GroupRole.LEADER, now.minus(Duration.ofDays(1))));
        groupMemberRepository.saveAndFlush(
                new GroupMember(groupId, member.getId(), GroupRole.MEMBER, now.minus(Duration.ofDays(1))));

        // Group task owned by caller (LEADER) with no assignment -> must not be counted for caller
        Long unassignedGroupTaskId = taskApi.createGroupTask(groupId, callerId, new NewGroupTaskCommand(
                "Leader unassigned group task", "", now.plus(Duration.ofHours(3)), TaskPriority.HIGH, TaskCategory.PROJECT, 60));
        var unassignedEntity = taskRepository.findById(unassignedGroupTaskId).orElseThrow();
        unassignedEntity.setStatus(TaskStatus.IN_PROGRESS);
        taskRepository.saveAndFlush(unassignedEntity);

        // Group task owned by caller (LEADER) accepted by another member -> must not be counted for caller
        Long memberAcceptedGroupTaskId = taskApi.createGroupTask(groupId, callerId, new NewGroupTaskCommand(
                "Leader task accepted by member", "", now.minus(Duration.ofHours(1)), TaskPriority.URGENT, TaskCategory.PROJECT, 45));
        jdbcTemplate.update(
                "INSERT INTO task_assignments (task_id, assignee_user_id, assigned_by_user_id, status, responded_at, created_at, updated_at) " +
                        "VALUES (?, ?, ?, 'ACCEPTED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                memberAcceptedGroupTaskId, member.getId(), callerId);

        callAuthenticated(HttpMethod.GET, "/v1/dashboard/summary", null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.total").value(0))
                .andExpect(jsonPath("$.data.completed").value(0))
                .andExpect(jsonPath("$.data.inProgress").value(0))
                .andExpect(jsonPath("$.data.overdue").value(0))
                .andExpect(jsonPath("$.data.dueSoon").value(0));
    }
}
