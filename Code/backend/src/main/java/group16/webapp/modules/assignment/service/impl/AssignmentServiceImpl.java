package group16.webapp.modules.assignment.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.assignment.api.AssignmentStatus;
import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.dto.AssignmentResponse;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.dto.AssignmentTaskSummary;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.assignment.repository.TaskAssignmentRepository;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.group.api.GroupAccessApi;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.modules.task.api.NewGroupTaskCommand;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.api.TaskSummary;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * AS-01/AS-02. Leader rights are checked with {@link GroupAccessApi#requireLeader} on every request (D16; the
 * check-then-write race is accepted, O12a). The group is always derived from the task (task_assignments has no
 * group_id). BR-04 (one PENDING/ACCEPTED assignment per task) is checked first and backed by the V8 partial
 * unique index for concurrent creates.
 */
@Service
public class AssignmentServiceImpl implements AssignmentService, AssignmentApi {

    private static final Set<AssignmentStatus> ACTIVE_STATUSES =
            EnumSet.of(AssignmentStatus.PENDING, AssignmentStatus.ACCEPTED);

    /** Statuses the assignee may set (D17); CANCELLED is the LEADER's (A2). */
    private static final Set<TaskStatus> ASSIGNEE_TASK_STATUSES =
            EnumSet.of(TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.COMPLETED);

    private final TaskAssignmentRepository repository;
    private final TaskApi taskApi;
    private final GroupAccessApi groupAccessApi;
    private final UserApi userApi;
    private final NotificationApi notificationApi;
    private final Clock clock;

    @Autowired
    public AssignmentServiceImpl(TaskAssignmentRepository repository, TaskApi taskApi,
                                 GroupAccessApi groupAccessApi, UserApi userApi, NotificationApi notificationApi) {
        this(repository, taskApi, groupAccessApi, userApi, notificationApi, Clock.systemUTC());
    }

    public AssignmentServiceImpl(TaskAssignmentRepository repository, TaskApi taskApi,
                                 GroupAccessApi groupAccessApi, UserApi userApi, NotificationApi notificationApi,
                                 Clock clock) {
        this.repository = repository;
        this.taskApi = taskApi;
        this.groupAccessApi = groupAccessApi;
        this.userApi = userApi;
        this.notificationApi = notificationApi;
        this.clock = clock;
    }

    @Override
    @Transactional(readOnly = true)
    public List<AssignmentResponse> list(Long callerId, AssignmentStatus status, Long groupId) {
        requireActiveCaller(callerId);
        List<TaskAssignment> assignments;
        if (groupId == null) {
            assignments = status == null
                    ? repository.findByAssigneeUserIdOrderByCreatedAtDescIdDesc(callerId)
                    : repository.findByAssigneeUserIdAndStatusOrderByCreatedAtDescIdDesc(callerId, status);
        } else {
            groupAccessApi.requireLeader(groupId, callerId);
            List<Long> taskIds = taskApi.groupTaskIds(groupId);
            if (taskIds.isEmpty()) {
                return List.of();
            }
            assignments = status == null
                    ? repository.findByTaskIdInOrderByCreatedAtDescIdDesc(taskIds)
                    : repository.findByTaskIdInAndStatusOrderByCreatedAtDescIdDesc(taskIds, status);
        }
        if (assignments.isEmpty()) {
            return List.of();
        }

        Set<Long> taskIds = new HashSet<>();
        assignments.forEach(a -> taskIds.add(a.getTaskId()));
        Map<Long, TaskSummary> summaries = taskApi.summaries(taskIds).stream()
                .collect(Collectors.toMap(TaskSummary::taskId, Function.identity()));
        // The caller's inbox shows only groups the caller is still an ACTIVE member of (D18, Q8); the LEADER's
        // group list (requireLeader above) is not filtered.
        Set<Long> visibleGroups = groupId == null ? groupAccessApi.activeGroupIds(callerId) : Set.of(groupId);
        // Assignments of soft-deleted tasks are left out (summaries skips deleted tasks).
        return assignments.stream()
                .filter(a -> summaries.containsKey(a.getTaskId()))
                .filter(a -> visibleGroups.contains(summaries.get(a.getTaskId()).groupId()))
                .map(a -> toResponse(a, summaries.get(a.getTaskId())))
                .toList();
    }

    @Override
    @Transactional
    public AssignmentResponse create(Long callerId, AssignmentCreateRequest request) {
        requireActiveCaller(callerId);
        Long taskId;
        if (request.newTask() != null) {
            AssignmentCreateRequest.NewGroupTask newTask = request.newTask();
            groupAccessApi.requireLeader(newTask.groupId(), callerId);
            requireAssignableMember(newTask.groupId(), request.assigneeUserId());
            taskId = taskApi.createGroupTask(newTask.groupId(), callerId, new NewGroupTaskCommand(
                    newTask.title(),
                    newTask.description(),
                    newTask.deadline(),
                    TaskPriority.valueOf(newTask.priority()),
                    TaskCategory.valueOf(newTask.category()),
                    newTask.estimatedDurationMinutes()));
        } else {
            taskId = request.taskId();
            // Personal, deleted and missing tasks give the same 404 (TV1 decision 2026-11-19).
            Long groupId = taskApi.findActiveGroupTaskGroupId(taskId)
                    .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
            groupAccessApi.requireLeader(groupId, callerId);
            requireAssignableMember(groupId, request.assigneeUserId());
            if (repository.existsByTaskIdAndStatusIn(taskId, ACTIVE_STATUSES)) {
                throw new AppException(ErrorCode.ASSIGNMENT_ALREADY_ACTIVE);
            }
        }

        TaskAssignment saved;
        try {
            saved = repository.saveAndFlush(new TaskAssignment(taskId, request.assigneeUserId(), callerId));
        } catch (DataIntegrityViolationException e) {
            // A concurrent create won the V8 partial unique index (BR-04).
            throw new AppException(ErrorCode.ASSIGNMENT_ALREADY_ACTIVE);
        }
        // Same transaction as the assignment (WP-1): a failed write rolls the assignment back, a repeat is a no-op.
        // The text carries no task description and no reasons.
        notificationApi.notify(saved.getAssigneeUserId(), NotificationType.TASK_ASSIGNED,
                "Bạn có công việc mới được giao",
                "Một công việc nhóm vừa được giao cho bạn. Hãy mở hộp thư giao việc để chấp nhận hoặc từ chối.",
                "TASK_ASSIGNMENT", saved.getId());
        return toResponse(saved, summaryOf(taskId));
    }

    @Override
    @Transactional
    public AssignmentResponse accept(Long callerId, Long assignmentId) {
        requireActiveCaller(callerId);
        lockForAssigneeInActiveGroup(callerId, assignmentId);
        if (repository.accept(assignmentId, callerId, now()) == 0) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        return reload(assignmentId);
    }

    @Override
    @Transactional
    public AssignmentResponse decline(Long callerId, Long assignmentId, String reason) {
        requireActiveCaller(callerId);
        lockForAssigneeInActiveGroup(callerId, assignmentId);
        if (repository.decline(assignmentId, callerId, reason.strip(), now()) == 0) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        return reload(assignmentId);
    }

    @Override
    @Transactional
    public AssignmentResponse revoke(Long callerId, Long assignmentId) {
        requireActiveCaller(callerId);
        TaskAssignment assignment = find(assignmentId);
        Long groupId = taskApi.findActiveGroupTaskGroupId(assignment.getTaskId())
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        // The current LEADER, not assigned_by_user_id (D16: after a transfer the former LEADER is a MEMBER).
        groupAccessApi.requireLeader(groupId, callerId);
        if (repository.revoke(assignmentId, now()) == 0) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        return reload(assignmentId);
    }

    /**
     * AS-03 (D17). Lock order, always: task_assignments row (FOR UPDATE) → team_groups row (FOR SHARE) → tasks row
     * (UPDATE). Membership mutations only take team_groups → group_members, revoke only the assignment row, and
     * accept/decline the assignment row then team_groups (same order, D18), so no lock cycle exists. A revoke that
     * commits first makes this call 409; a revoke that comes second waits for this transaction and then still
     * revokes. A removal from the group that commits first makes this call 403; one that comes second waits on the
     * group lock. Membership is checked before the assignment status, so a former member gets 403 even for an
     * assignment that is no longer ACCEPTED.
     */
    @Override
    @Transactional
    public AssignmentResponse changeTaskStatus(Long callerId, Long assignmentId,
                                               AssignmentTaskStatusRequest request) {
        // Body validation first, like @Valid: CANCELLED is 400 before any 401/403/404/409 check (TV1, review N1).
        if (!ASSIGNEE_TASK_STATUSES.contains(request.status())) {
            throw new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(),
                    Map.of("status", "must be one of TODO, IN_PROGRESS, COMPLETED"));
        }
        requireActiveCaller(callerId);
        TaskAssignment assignment = lockForAssigneeInActiveGroup(callerId, assignmentId);
        if (assignment.getStatus() != AssignmentStatus.ACCEPTED) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }

        TaskSummary task = taskApi.changeGroupTaskStatus(assignment.getTaskId(), request.status(), request.version());
        return toResponse(assignment, task);
    }

    @Override
    @Transactional(readOnly = true)
    public Set<Long> acceptedTaskIds(Long userId) {
        if (userId == null) {
            return Set.of();
        }
        List<Long> accepted = repository.findAcceptedTaskIds(userId);
        if (accepted.isEmpty()) {
            return Set.of();
        }
        // D18 (Q7): read-time filter. Tasks of groups the user left are ignored; if the user is added back, the
        // stored ACCEPTED assignments count again. No assignment row is changed.
        Set<Long> activeGroups = groupAccessApi.activeGroupIds(userId);
        return taskApi.summaries(accepted).stream()
                .filter(task -> task.groupId() != null && activeGroups.contains(task.groupId()))
                .map(TaskSummary::taskId)
                .collect(Collectors.toUnmodifiableSet());
    }

    private void requireActiveCaller(Long callerId) {
        userApi.findById(callerId)
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
    }

    /** The assignee must be an ACTIVE member (leaders included) with an active account; else 400 INVALID_INPUT. */
    private void requireAssignableMember(Long groupId, Long assigneeUserId) {
        boolean activeAccount = userApi.findById(assigneeUserId).map(UserSummary::active).orElse(false);
        if (!activeAccount || !groupAccessApi.isActiveMember(groupId, assigneeUserId)) {
            throw new AppException(ErrorCode.INVALID_INPUT);
        }
    }

    /**
     * The single assignee guard of accept, decline and AS-03, in the D17 lock order: the assignment row FOR UPDATE,
     * then the group FOR SHARE with the membership read after it (D18). 404 missing assignment or deleted task; 403
     * not the assignee or no longer an ACTIVE member. The caller then checks the assignment status (409).
     */
    private TaskAssignment lockForAssigneeInActiveGroup(Long callerId, Long assignmentId) {
        TaskAssignment assignment = repository.findByIdForUpdate(assignmentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        if (!assignment.getAssigneeUserId().equals(callerId)) {
            throw new AppException(ErrorCode.FORBIDDEN);
        }
        Long groupId = taskApi.findActiveGroupTaskGroupId(assignment.getTaskId())
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        groupAccessApi.requireMemberLocked(groupId, callerId);
        return assignment;
    }

    private TaskAssignment find(Long assignmentId) {
        return repository.findById(assignmentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
    }

    private AssignmentResponse reload(Long assignmentId) {
        TaskAssignment assignment = find(assignmentId);
        return toResponse(assignment, summaryOf(assignment.getTaskId()));
    }

    private TaskSummary summaryOf(Long taskId) {
        return taskApi.summaries(List.of(taskId)).stream().findFirst().orElse(null);
    }

    private Instant now() {
        return Instant.now(clock);
    }

    private static AssignmentResponse toResponse(TaskAssignment a, TaskSummary task) {
        AssignmentTaskSummary summary = task == null ? null : new AssignmentTaskSummary(
                task.taskId(),
                task.title(),
                task.deadline(),
                task.priority() == null ? null : task.priority().name(),
                task.status() == null ? null : task.status().name(),
                task.version());
        return new AssignmentResponse(
                a.getId(),
                a.getStatus(),
                a.getAssigneeUserId(),
                a.getAssignedByUserId(),
                a.getDeclineReason(),
                a.getRespondedAt(),
                a.getCreatedAt(),
                summary);
    }
}
