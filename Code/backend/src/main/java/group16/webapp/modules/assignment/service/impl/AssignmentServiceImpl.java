package group16.webapp.modules.assignment.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.assignment.api.AssignmentStatus;
import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.dto.AssignmentDestinationResponse;
import group16.webapp.modules.assignment.dto.AssignmentReopenRequest;
import group16.webapp.modules.assignment.dto.AssignmentResponse;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.dto.AssignmentTaskSummary;
import group16.webapp.modules.assignment.entity.AssignmentHistory;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.assignment.repository.AssignmentHistoryRepository;
import group16.webapp.modules.assignment.repository.TaskAssignmentRepository;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.group.api.GroupAccessApi;
import group16.webapp.modules.group.api.GroupMembershipEndListener;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.modules.schedule.api.ConflictCause;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.task.api.GroupTaskUpdateCommand;
import group16.webapp.modules.task.api.GroupTaskUpdateResult;
import group16.webapp.modules.task.api.GroupTaskView;
import group16.webapp.modules.task.api.NewGroupTaskCommand;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.api.TaskSummary;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * AS-01/AS-02 and the WP-4 lifecycle (complete, reopen, cancel, revoke, reassign, membership ended, session
 * completion support). Leader rights are checked with {@link GroupAccessApi#requireLeader} on every request (D16).
 * The group is always derived from the task (task_assignments has no group_id). BR-04 (one PENDING/ACCEPTED
 * assignment per task) is checked first and backed by the V8 partial unique index for concurrent creates.
 *
 * <p><b>Lock order of every command (WP-3; replaces the D17 order assignment, group, task):</b> group row
 * (FOR SHARE, or FOR UPDATE for membership mutations and the task cancel), then assignment rows (id ascending),
 * then the owner schedule lock (WP-5, user id ascending), then the owner's proposal and the session rows (inside
 * {@link ScheduleApi}), then the task row. Confirm reads the task row without locking it and locks no session row
 * before it writes them; the Group Task update takes the owner lock and the task row only. The group of a
 * command is discovered from immutable data (assignment.task_id, tasks.group_id) before any lock; everything that
 * decides the outcome is read again after the locks. A command never takes an earlier-ranked lock while it holds
 * a later-ranked one.
 *
 * <p>Every transition commits the business state, the schedule invalidation, the {@code assignment_history} row
 * and the notification in one transaction. A transition is guarded by the locked row's current state (and the
 * task version where the client sends one), so a retry fails with 409 and writes nothing; the notification event
 * key carries the assignment's {@code lifecycle_seq}, so legitimate repeated cycles stay distinct.
 */
@Service
public class AssignmentServiceImpl implements AssignmentService, AssignmentApi, GroupMembershipEndListener {

    private static final Set<AssignmentStatus> ACTIVE_STATUSES =
            EnumSet.of(AssignmentStatus.PENDING, AssignmentStatus.ACCEPTED);

    /** Statuses the assignee may set (D17, WP-4); a COMPLETED task is reopened only by the LEADER. */
    private static final Set<TaskStatus> ASSIGNEE_TASK_STATUSES =
            EnumSet.of(TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.COMPLETED);

    private static final Set<TaskStatus> OPEN_TASK_STATUSES = EnumSet.of(TaskStatus.TODO, TaskStatus.IN_PROGRESS);

    static final String REASON_LEADER_REVOKED = "LEADER_REVOKED";
    static final String REASON_MEMBERSHIP_ENDED = "MEMBERSHIP_ENDED";
    static final String REASON_TASK_CANCELLED = "TASK_CANCELLED";
    static final String REASON_LEGACY_INELIGIBLE = "LEGACY_INELIGIBLE";
    static final String REASON_TASK_COMPLETED = "TASK_COMPLETED";
    /** Session cancel reason when the assignment's task got its first child (task hierarchy Q5, PR-T04). */
    static final String REASON_TASK_BECAME_PARENT = "TASK_BECAME_PARENT";

    private static final String REFERENCE_TYPE = "TASK_ASSIGNMENT";

    private final TaskAssignmentRepository repository;
    private final AssignmentHistoryRepository historyRepository;
    private final TaskApi taskApi;
    private final GroupAccessApi groupAccessApi;
    private final UserApi userApi;
    private final NotificationApi notificationApi;
    private final ScheduleApi scheduleApi;
    private final Clock clock;

    @PersistenceContext
    private EntityManager entityManager;

    @Autowired
    public AssignmentServiceImpl(TaskAssignmentRepository repository, AssignmentHistoryRepository historyRepository,
                                 TaskApi taskApi, GroupAccessApi groupAccessApi, UserApi userApi,
                                 NotificationApi notificationApi, ScheduleApi scheduleApi) {
        this(repository, historyRepository, taskApi, groupAccessApi, userApi, notificationApi, scheduleApi,
                Clock.systemUTC());
    }

    public AssignmentServiceImpl(TaskAssignmentRepository repository, AssignmentHistoryRepository historyRepository,
                                 TaskApi taskApi, GroupAccessApi groupAccessApi, UserApi userApi,
                                 NotificationApi notificationApi, ScheduleApi scheduleApi, Clock clock) {
        this.repository = repository;
        this.historyRepository = historyRepository;
        this.taskApi = taskApi;
        this.groupAccessApi = groupAccessApi;
        this.userApi = userApi;
        this.notificationApi = notificationApi;
        this.scheduleApi = scheduleApi;
        this.clock = clock;
    }

    // ------------------------------------------------------------------------------------------------ queries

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
        // The caller's inbox shows only groups the caller is still an ACTIVE member of (D18, Q8), and an open
        // assignment only while it is eligible (not legacy-ambiguous, created in the current admission); the
        // LEADER's group list (requireLeader above) is not filtered, so the LEADER can still revoke such rows.
        Map<Long, Instant> joinedByGroup = groupId == null ? groupAccessApi.activeJoinedAtByGroup(callerId) : Map.of();
        // Assignments of soft-deleted tasks are left out (summaries skips deleted tasks).
        return assignments.stream()
                .filter(a -> summaries.containsKey(a.getTaskId()))
                .filter(a -> groupId != null || visibleToAssignee(a, summaries.get(a.getTaskId()), joinedByGroup))
                .map(a -> toResponse(a, summaries.get(a.getTaskId())))
                .toList();
    }

    @Override
    @Transactional(readOnly = true)
    public AssignmentDestinationResponse destination(Long callerId, Long assignmentId) {
        requireActiveCaller(callerId);
        Long taskId = repository.findTaskIdById(assignmentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        Long groupId = taskApi.findActiveGroupTaskGroupId(taskId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        // The current LEADER of the task's actual group (D16); a former LEADER, a member or an outsider gets 403.
        groupAccessApi.requireLeader(groupId, callerId);
        return new AssignmentDestinationResponse(groupId, taskId);
    }

    private static boolean visibleToAssignee(TaskAssignment a, TaskSummary task, Map<Long, Instant> joinedByGroup) {
        Instant joinedAt = task.groupId() == null ? null : joinedByGroup.get(task.groupId());
        if (joinedAt == null) {
            return false;
        }
        return !ACTIVE_STATUSES.contains(a.getStatus()) || admissionOk(a, joinedAt);
    }

    // ----------------------------------------------------------------------------------------- create/reassign

    @Override
    @Transactional
    public AssignmentResponse create(Long callerId, AssignmentCreateRequest request) {
        requireActiveCaller(callerId);
        Instant now = now();
        Long taskId;
        Long groupId;
        Integer budget;
        if (request.newTask() != null) {
            AssignmentCreateRequest.NewGroupTask newTask = request.newTask();
            groupId = newTask.groupId();
            Long parentTaskId = newTask.parentTaskId();
            if (parentTaskId == null) {
                groupAccessApi.lockGroupsShared(List.of(groupId));
            } else {
                // Task hierarchy A′ (PR-T04, TV1 Q-B): a child is created only under the group FOR UPDATE, so it
                // cannot race the parent's completion (also FOR UPDATE) nor a status change of the parent while it
                // is still a leaf (FOR SHARE).
                groupAccessApi.lockGroupExclusive(groupId);
            }
            groupAccessApi.requireLeader(groupId, callerId);
            requireAssignableMember(groupId, request.assigneeUserId());
            NewGroupTaskCommand command = new NewGroupTaskCommand(
                    newTask.title(),
                    newTask.description(),
                    newTask.deadline(),
                    TaskPriority.valueOf(newTask.priority()),
                    TaskCategory.valueOf(newTask.category()),
                    newTask.estimatedDurationMinutes(),
                    newTask.categoryOtherLabel(),
                    newTask.referenceLinks(),
                    parentTaskId);
            if (parentTaskId != null) {
                // Same error order as a root create: an invalid body is 400 before the parent guard (404/409) and
                // before the Q5 release (review T04).
                taskApi.validateNewGroupTask(command);
                if (taskApi.checkNewGroupParent(groupId, callerId, parentTaskId)) {
                    parentGotFirstChild(callerId, groupId, parentTaskId, now);
                }
            }
            taskId = taskApi.createGroupTask(groupId, callerId, command);
            budget = newTask.estimatedDurationMinutes();
        } else {
            taskId = request.taskId();
            // Personal, deleted and missing tasks give the same 404 (TV1 decision 2026-11-19).
            groupId = taskApi.findActiveGroupTaskGroupId(taskId)
                    .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
            groupAccessApi.lockGroupsShared(List.of(groupId));
            groupAccessApi.requireLeader(groupId, callerId);
            requireAssignableMember(groupId, request.assigneeUserId());
            budget = prepareReassignment(callerId, groupId, taskId, request.remainingMinutes(), now);
        }

        TaskAssignment fresh = new TaskAssignment(taskId, request.assigneeUserId(), callerId);
        fresh.setBudgetMinutes(budget);
        TaskAssignment saved;
        try {
            saved = repository.saveAndFlush(fresh);
        } catch (DataIntegrityViolationException e) {
            // A concurrent create won the V8 partial unique index (BR-04).
            throw new AppException(ErrorCode.ASSIGNMENT_ALREADY_ACTIVE);
        }
        int seq = saved.nextLifecycleSeq();
        recordHistory(new AssignmentHistory(saved.getId(), seq, taskId, groupId, saved.getAssigneeUserId(),
                "CREATED", now)
                .status(null, AssignmentStatus.PENDING.name())
                .actor(callerId)
                .minutes(budget, 0));
        repository.saveAndFlush(saved);
        // Same transaction as the assignment (WP-1): a failed write rolls the assignment back, a repeat is a no-op.
        // The text carries no task description and no reasons.
        notificationApi.notify(saved.getAssigneeUserId(), NotificationType.TASK_ASSIGNED,
                "Bạn có công việc mới được giao",
                "Một công việc nhóm vừa được giao cho bạn. Hãy mở hộp thư giao việc để chấp nhận hoặc từ chối.",
                REFERENCE_TYPE, saved.getId());
        return toResponse(saved, summaryOf(taskId));
    }

    /**
     * Reassignment of an existing task (the group is already locked FOR SHARE): closes an ineligible active row
     * under lock, rejects an eligible one, and validates {@code remainingMinutes}. Returns the budget of the new
     * assignment. The task row is locked here (after any assignment row), and a task with earlier progress starts
     * the new attempt in TODO.
     */
    private Integer prepareReassignment(Long callerId, Long groupId, Long taskId, Integer remainingMinutes,
                                        Instant now) {
        Optional<Long> activeId = repository.findActiveIdByTaskId(taskId);
        if (activeId.isPresent()) {
            TaskAssignment active = lockAssignment(activeId.get());
            if (ACTIVE_STATUSES.contains(active.getStatus())) {
                Optional<Instant> joinedAt = groupAccessApi.activeJoinedAt(groupId, active.getAssigneeUserId());
                if (joinedAt.isPresent() && admissionOk(active, joinedAt.get())) {
                    throw new AppException(ErrorCode.ASSIGNMENT_ALREADY_ACTIVE);
                }
                // Ineligible leftover (legacy-ambiguous, or created in an earlier admission): close it with a
                // recorded reason before the new assignment is inserted, so it never blocks a fresh one.
                endAssignment(active, groupId, REASON_LEGACY_INELIGIBLE, null, callerId, now,
                        "LEGACY_INELIGIBLE", null, null);
            }
        }

        TaskSummary current = taskApi.summaries(List.of(taskId)).stream().findFirst()
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        if (current.status() == TaskStatus.COMPLETED || current.status() == TaskStatus.CANCELLED) {
            // A completed task goes through reopening first; a cancelled one cannot be assigned.
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        GroupTaskView view = taskApi.groupTask(groupId, taskId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));

        // The same policy the Leader-only reassign requirement of the Group Task detail reports (ReassignPolicy).
        boolean priorProgress = ReassignPolicy.requiresRemaining(current.status(),
                repository.findByTaskIdInOrderByCreatedAtDescIdDesc(List.of(taskId)), scheduleApi);
        Integer budget = ReassignPolicy.budget(priorProgress, remainingMinutes, view.estimatedDurationMinutes());
        if (current.status() == TaskStatus.IN_PROGRESS) {
            // The new attempt starts in TODO; completed minutes stay with the original assignment.
            taskApi.transitionGroupTask(taskId, EnumSet.of(TaskStatus.IN_PROGRESS), TaskStatus.TODO, null);
        }
        return budget;
    }

    /**
     * Task hierarchy Q5 and Q14 (PR-T04): the group task got its first live child. A parent is never worked on
     * directly, so the not-ended sessions (in progress included) of its in-effect (PENDING or ACCEPTED) assignment
     * are cancelled with the reason TASK_BECAME_PARENT (same policy as an ended assignment: ended and COMPLETED sessions kept, an affected draft
     * cancelled as a whole) and a TASK_BECAME_PARENT history row is written on that assignment; nobody is notified.
     * The assignment itself stays as it is: its assignee confirms the parent once the children are done (Q1). Runs
     * under the group FOR UPDATE lock, before the child row is written (lock order: group, assignment, owner,
     * proposal, sessions, task rows).
     */
    private void parentGotFirstChild(Long callerId, Long groupId, Long parentTaskId, Instant now) {
        Optional<Long> activeId = repository.findActiveIdByTaskId(parentTaskId);
        if (activeId.isEmpty()) {
            return;
        }
        TaskAssignment assignment = lockAssignment(activeId.get());
        if (!ACTIVE_STATUSES.contains(assignment.getStatus())) {
            return;
        }
        ScheduleApi.SessionInvalidation invalidation = scheduleApi.invalidateForEndedAssignment(assignment.getId(),
                parentTaskId, assignment.getAssigneeUserId(), legacyScopeVerifiable(assignment), now,
                REASON_TASK_BECAME_PARENT);
        TaskSummary parent = currentTask(parentTaskId);
        int seq = assignment.nextLifecycleSeq();
        recordHistory(new AssignmentHistory(assignment.getId(), seq, parentTaskId, groupId,
                assignment.getAssigneeUserId(), "TASK_BECAME_PARENT", now)
                .status(assignment.getStatus().name(), assignment.getStatus().name())
                .task(parent.status().name(), parent.status().name(), parent.version())
                .actor(callerId)
                .minutes(assignment.getBudgetMinutes(), scheduleApi.completedMinutes(assignment.getId()))
                .invalidation(invalidation.cancelled(), invalidation.legacyCancelled(), invalidation.legacySkipped()));
        repository.saveAndFlush(assignment);
    }

    // ------------------------------------------------------------------------------------ group task update

    /**
     * WP-5 Leader-only, versioned update of a Group Task ({@code PUT /v1/groups/{groupId}/tasks/{taskId}}). Lock
     * order: the group FOR UPDATE (like the task cancel: Accept, Decline, Revoke, Reassign and every membership
     * command take it SHARE or stronger, so none runs in between and the effective assignment cannot change), then the
     * effective assignment FOR UPDATE, then the recipient's owner schedule lock, then the task row (inside
     * {@link TaskApi#updateGroupTask}), where the version is compared. The task keeps its identity and the
     * assignment keeps its status and history (PENDING stays PENDING, ACCEPTED stays ACCEPTED); changing the person
     * still needs revoke and reassign. Only the current eligible recipient is notified, once, and only when the
     * normalized content changed; a deadline or estimate change revalidates the recipient's CONFIRMED sessions.
     */
    @Override
    @Transactional
    public GroupTaskUpdateResult updateGroupTask(Long callerId, Long groupId, Long taskId,
                                                 GroupTaskUpdateCommand command) {
        requireActiveCaller(callerId);
        groupAccessApi.lockGroupExclusive(groupId);
        groupAccessApi.requireLeader(groupId, callerId);
        Long taskGroup = taskApi.findActiveGroupTaskGroupId(taskId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        if (!taskGroup.equals(groupId)) {
            throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
        }

        TaskAssignment recipient = null;
        Optional<Long> activeId = repository.findActiveIdByTaskId(taskId);
        if (activeId.isPresent()) {
            TaskAssignment locked = lockAssignment(activeId.get());
            if (ACTIVE_STATUSES.contains(locked.getStatus())) {
                Optional<Instant> joinedAt = groupAccessApi.activeJoinedAt(groupId, locked.getAssigneeUserId());
                if (joinedAt.isPresent() && admissionOk(locked, joinedAt.get())) {
                    recipient = locked;
                }
            }
        }
        if (recipient != null) {
            scheduleApi.lockOwnersForSourceWrite(List.of(recipient.getAssigneeUserId()));
        }

        GroupTaskUpdateResult result = taskApi.updateGroupTask(taskId, command);
        if (!result.changed() || recipient == null) {
            return result;
        }
        // Event identity: the new task version, so a retried delivery is a no-op and every real edit is distinct.
        notifyEvent(recipient.getAssigneeUserId(), recipient, result.task().version(), NotificationType.TASK_UPDATED,
                "Công việc được giao cho bạn đã thay đổi",
                "Nội dung công việc nhóm đã được chỉnh sửa (" + String.join(", ", result.changedFields())
                        + "). Hãy mở lại chi tiết để xem bản mới.");
        if (recipient.getStatus() == AssignmentStatus.ACCEPTED && result.schedulingInputsChanged()) {
            scheduleApi.sourcesChanged(recipient.getAssigneeUserId(), ConflictCause.TASK_UPDATE);
        }
        return result;
    }

    // ------------------------------------------------------------------------------------ accept / decline

    @Override
    @Transactional
    public AssignmentResponse accept(Long callerId, Long assignmentId, Integer taskVersion) {
        requireActiveCaller(callerId);
        Instant now = now();
        TaskAssignment assignment = lockForAssigneeInActiveGroup(callerId, assignmentId);
        if (assignment.getStatus() != AssignmentStatus.PENDING || !eligibleAdmission(assignment)) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        // WP-5 (P0-OP-10): the assignee accepts the content they viewed. The task row is locked (rank after the
        // assignment), so an edit that committed before this point is seen and one that comes later waits for us.
        // A stale version leaves the assignment PENDING: nothing is written, no history, no notification.
        TaskSummary current = taskApi.lockGroupTask(assignment.getTaskId());
        if (!java.util.Objects.equals(current.version(), taskVersion)) {
            throw new AppException(ErrorCode.STALE_VERSION);
        }
        assignment.accept(now);
        int seq = assignment.nextLifecycleSeq();
        recordHistory(new AssignmentHistory(assignmentId, seq, assignment.getTaskId(), groupOf(assignment),
                callerId, "ACCEPTED", now)
                .status(AssignmentStatus.PENDING.name(), AssignmentStatus.ACCEPTED.name())
                .actor(callerId));
        repository.saveAndFlush(assignment);
        return reload(assignmentId);
    }

    @Override
    @Transactional
    public AssignmentResponse decline(Long callerId, Long assignmentId, String reason) {
        requireActiveCaller(callerId);
        Instant now = now();
        TaskAssignment assignment = lockForAssigneeInActiveGroup(callerId, assignmentId);
        if (assignment.getStatus() != AssignmentStatus.PENDING || !eligibleAdmission(assignment)) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        String stripped = reason.strip();
        assignment.decline(stripped, now);
        int seq = assignment.nextLifecycleSeq();
        recordHistory(new AssignmentHistory(assignmentId, seq, assignment.getTaskId(), groupOf(assignment),
                callerId, "DECLINED", now)
                .status(AssignmentStatus.PENDING.name(), AssignmentStatus.DECLINED.name())
                .actor(callerId)
                .reason(null, stripped));
        repository.saveAndFlush(assignment);
        return reload(assignmentId);
    }

    // ------------------------------------------------------------------------------------------------ revoke

    @Override
    @Transactional
    public AssignmentResponse revoke(Long callerId, Long assignmentId, String reason) {
        requireActiveCaller(callerId);
        String stripped = requireReason(reason);
        Instant now = now();
        Long groupId = groupOfAssignment(assignmentId);
        groupAccessApi.lockGroupsShared(List.of(groupId));
        // The current LEADER, not assigned_by_user_id (D16: after a transfer the former LEADER is a MEMBER).
        groupAccessApi.requireLeader(groupId, callerId);
        TaskAssignment assignment = lockAssignment(assignmentId);
        if (!ACTIVE_STATUSES.contains(assignment.getStatus())) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        TaskSummary task = currentTask(assignment.getTaskId());
        if (task.status() == TaskStatus.COMPLETED) {
            // A completed task must be reopened before any further lifecycle work.
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        endAssignment(assignment, groupId, REASON_LEADER_REVOKED, stripped, callerId, now, "REVOKED", task, task);
        notifyAssignee(assignment, NotificationType.ASSIGNMENT_REVOKED, "Giao việc đã bị thu hồi",
                "Một công việc nhóm đã được thu hồi khỏi bạn.");
        return reload(assignmentId);
    }

    // ------------------------------------------------------------------------------ task status / complete

    /**
     * AS-03 (D17, WP-4). Lock order: group FOR SHARE (membership read after it, D18), assignment FOR UPDATE, the
     * owner's proposal and sessions (completion only), task row. 403 for anyone but the assignee or a former
     * member; 409 DATA_CONFLICT for a non-ACCEPTED or ineligible assignment, a task that is not TODO/IN_PROGRESS
     * (COMPLETED included: only the LEADER reopens); 409 STALE_VERSION for an old task version.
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
        Instant now = now();
        // Task hierarchy A′ (PR-T04, Q12): completing a parent takes the group FOR UPDATE, so no child can be
        // reopened, completed or created meanwhile; a leaf keeps FOR SHARE. The mode is chosen up front from a
        // scalar read (a lock is never upgraded) and checked again under the lock below.
        boolean completing = request.status() == TaskStatus.COMPLETED;
        boolean parentLock = completing && repository.findTaskIdById(assignmentId)
                .map(taskApi::hasLiveChildren).orElse(false);
        TaskAssignment assignment = lockForAssigneeInActiveGroup(callerId, assignmentId, parentLock);
        if (assignment.getStatus() != AssignmentStatus.ACCEPTED || !eligibleAdmission(assignment)) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        if (completing && !parentLock && taskApi.hasLiveChildren(assignment.getTaskId())) {
            // The task got its first child after the read and before the lock: the shared lock is not enough.
            // Rare; the client retries and then takes the parent path.
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }

        if (request.status() != TaskStatus.COMPLETED) {
            TaskSummary task = taskApi.transitionGroupTask(assignment.getTaskId(), OPEN_TASK_STATUSES,
                    request.status(), request.version());
            return toResponse(assignment, task);
        }

        // Completion: sessions that have not ended are cancelled (owner lock, proposal and session rows, all before the task row).
        Long groupId = groupOf(assignment);
        TaskSummary before = currentTask(assignment.getTaskId());
        // Hierarchy rules before any session is cancelled (PR-T04); transitionGroupTask checks them again.
        taskApi.precheckGroupTransition(assignment.getTaskId(), OPEN_TASK_STATUSES, TaskStatus.COMPLETED,
                request.version());
        ScheduleApi.SessionInvalidation invalidation = scheduleApi.invalidateForEndedAssignment(
                assignment.getId(), assignment.getTaskId(), assignment.getAssigneeUserId(),
                legacyScopeVerifiable(assignment), now, REASON_TASK_COMPLETED);
        TaskSummary after = taskApi.transitionGroupTask(assignment.getTaskId(), OPEN_TASK_STATUSES,
                TaskStatus.COMPLETED, request.version());
        int seq = assignment.nextLifecycleSeq();
        recordHistory(new AssignmentHistory(assignment.getId(), seq, assignment.getTaskId(), groupId,
                assignment.getAssigneeUserId(), "TASK_COMPLETED", now)
                .status(AssignmentStatus.ACCEPTED.name(), AssignmentStatus.ACCEPTED.name())
                .task(before.status().name(), after.status().name(), after.version())
                .actor(callerId)
                .minutes(assignment.getBudgetMinutes(), scheduleApi.completedMinutes(assignment.getId()))
                .invalidation(invalidation.cancelled(), invalidation.legacyCancelled(), invalidation.legacySkipped()));
        repository.saveAndFlush(assignment);
        groupAccessApi.activeLeaderId(groupId).ifPresent(leaderId -> notifyEvent(leaderId, assignment, seq,
                NotificationType.TASK_COMPLETED, "Công việc nhóm đã hoàn thành",
                "Một công việc nhóm đã được đánh dấu hoàn thành."));
        return toResponse(assignment, after);
    }

    @Override
    @Transactional
    public AssignmentResponse reopen(Long callerId, Long assignmentId, AssignmentReopenRequest request) {
        requireActiveCaller(callerId);
        String reason = requireReason(request.reason());
        Instant now = now();
        Long groupId = groupOfAssignment(assignmentId);
        groupAccessApi.lockGroupsShared(List.of(groupId));
        groupAccessApi.requireLeader(groupId, callerId);
        TaskAssignment assignment = lockAssignment(assignmentId);
        Optional<Instant> joinedAt = groupAccessApi.activeJoinedAt(groupId, assignment.getAssigneeUserId());
        if (assignment.getStatus() != AssignmentStatus.ACCEPTED
                || joinedAt.isEmpty() || !admissionOk(assignment, joinedAt.get())) {
            // The assignment has ended (or is no longer eligible): nothing to reopen.
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        TaskSummary before = currentTask(assignment.getTaskId());
        TaskSummary after = taskApi.transitionGroupTask(assignment.getTaskId(), EnumSet.of(TaskStatus.COMPLETED),
                TaskStatus.TODO, request.version());
        int seq = assignment.nextLifecycleSeq();
        recordHistory(new AssignmentHistory(assignment.getId(), seq, assignment.getTaskId(), groupId,
                assignment.getAssigneeUserId(), "TASK_REOPENED", now)
                .status(AssignmentStatus.ACCEPTED.name(), AssignmentStatus.ACCEPTED.name())
                .task(before.status().name(), after.status().name(), after.version())
                .actor(callerId)
                .reason(null, reason)
                .minutes(assignment.getBudgetMinutes(), scheduleApi.completedMinutes(assignment.getId())));
        repository.saveAndFlush(assignment);
        notifyEvent(assignment.getAssigneeUserId(), assignment, seq, NotificationType.TASK_REOPENED,
                "Công việc được mở lại", "Một công việc nhóm đã hoàn thành được mở lại cho bạn.");
        return toResponse(assignment, after);
    }

    @Override
    @Transactional
    public AssignmentTaskSummary cancelTask(Long callerId, Long taskId, AssignmentReopenRequest request) {
        requireActiveCaller(callerId);
        String reason = requireReason(request.reason());
        Instant now = now();
        // The LEADER's right comes from the task's actual group. FOR UPDATE here (and not FOR SHARE) so that no
        // assignment can be created for the group while the effective one is being ended.
        Long groupId = taskApi.findActiveGroupTaskGroupId(taskId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        groupAccessApi.lockGroupExclusive(groupId);
        groupAccessApi.requireLeader(groupId, callerId);

        TaskAssignment assignment = null;
        Optional<Long> activeId = repository.findActiveIdByTaskId(taskId);
        if (activeId.isPresent()) {
            TaskAssignment locked = lockAssignment(activeId.get());
            if (ACTIVE_STATUSES.contains(locked.getStatus())) {
                assignment = locked;
            }
        }
        TaskSummary before = currentTask(taskId);
        if (!OPEN_TASK_STATUSES.contains(before.status())) {
            // COMPLETED goes through reopening first; CANCELLED is already cancelled.
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        // Hierarchy rules before any session is cancelled (PR-T04); transitionGroupTask checks them again.
        taskApi.precheckGroupTransition(taskId, OPEN_TASK_STATUSES, TaskStatus.CANCELLED, request.version());
        ScheduleApi.SessionInvalidation invalidation = assignment == null ? ScheduleApi.SessionInvalidation.none()
                : scheduleApi.invalidateForEndedAssignment(assignment.getId(), taskId, assignment.getAssigneeUserId(),
                legacyScopeVerifiable(assignment), now, REASON_TASK_CANCELLED);
        TaskSummary after = taskApi.transitionGroupTask(taskId, OPEN_TASK_STATUSES, TaskStatus.CANCELLED,
                request.version());
        if (assignment != null) {
            AssignmentStatus from = assignment.getStatus();
            assignment.end(REASON_TASK_CANCELLED, reason, callerId, now);
            int seq = assignment.nextLifecycleSeq();
            recordHistory(new AssignmentHistory(assignment.getId(), seq, taskId, groupId,
                    assignment.getAssigneeUserId(), "TASK_CANCELLED", now)
                    .status(from.name(), AssignmentStatus.REVOKED.name())
                    .task(before.status().name(), after.status().name(), after.version())
                    .actor(callerId)
                    .reason(REASON_TASK_CANCELLED, reason)
                    .minutes(assignment.getBudgetMinutes(), scheduleApi.completedMinutes(assignment.getId()))
                    .invalidation(invalidation.cancelled(), invalidation.legacyCancelled(),
                            invalidation.legacySkipped()));
            repository.saveAndFlush(assignment);
            notifyEvent(assignment.getAssigneeUserId(), assignment, seq, NotificationType.TASK_CANCELLED,
                    "Công việc bị hủy", "Một công việc nhóm được giao cho bạn đã bị hủy.");
        }
        return toTaskSummary(after);
    }

    /**
     * Audit TGE-04: the per-assignment reopen needs an ACCEPTED, eligible assignment, so a task completed by an
     * assignee who then left (assignment ended with MEMBERSHIP_ENDED) could never be changed again. Here the LEADER
     * reopens the task itself; while an eligible assignment is in effect the per-assignment reopen is the only path
     * (409 DATA_CONFLICT). Lock order as in {@link #cancelTask}: group FOR UPDATE, assignment, task. The event is
     * recorded on the task's in-effect (ineligible) assignment, else on its latest one; nobody is notified, because
     * the former assignee is no longer a member of the group.
     */
    @Override
    @Transactional
    public AssignmentTaskSummary reopenTask(Long callerId, Long taskId, AssignmentReopenRequest request) {
        requireActiveCaller(callerId);
        String reason = requireReason(request.reason());
        Instant now = now();
        Long groupId = taskApi.findActiveGroupTaskGroupId(taskId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        groupAccessApi.lockGroupExclusive(groupId);
        groupAccessApi.requireLeader(groupId, callerId);

        Optional<Long> recordOn = repository.findActiveIdByTaskId(taskId)
                .or(() -> repository.findByTaskIdInOrderByCreatedAtDescIdDesc(List.of(taskId)).stream()
                        .findFirst().map(TaskAssignment::getId));
        TaskAssignment assignment = recordOn.map(this::lockAssignment).orElse(null);
        if (assignment != null && ACTIVE_STATUSES.contains(assignment.getStatus())) {
            Optional<Instant> joinedAt = groupAccessApi.activeJoinedAt(groupId, assignment.getAssigneeUserId());
            if (joinedAt.isPresent() && admissionOk(assignment, joinedAt.get())) {
                // The assignment is still in effect: reopen it through POST /{id}/reopen.
                throw new AppException(ErrorCode.DATA_CONFLICT);
            }
        }
        TaskSummary before = currentTask(taskId);
        TaskSummary after = taskApi.transitionGroupTask(taskId, EnumSet.of(TaskStatus.COMPLETED), TaskStatus.TODO,
                request.version());
        if (assignment != null) {
            int seq = assignment.nextLifecycleSeq();
            recordHistory(new AssignmentHistory(assignment.getId(), seq, taskId, groupId,
                    assignment.getAssigneeUserId(), "TASK_REOPENED", now)
                    .status(assignment.getStatus().name(), assignment.getStatus().name())
                    .task(before.status().name(), after.status().name(), after.version())
                    .actor(callerId)
                    .reason(null, reason)
                    .minutes(assignment.getBudgetMinutes(), scheduleApi.completedMinutes(assignment.getId())));
            repository.saveAndFlush(assignment);
        }
        return toTaskSummary(after);
    }

    // ----------------------------------------------------------------------------- membership ended (leave)

    /**
     * Leave and removal (D18, changed by WP-4): the member's PENDING and ACCEPTED assignments of this group end
     * with the reason MEMBERSHIP_ENDED and their schedules are reconciled. The caller holds the group FOR UPDATE, so
     * no assignment can be created for the group meanwhile and the ids read here are the complete set. Rejoining
     * requires a new assignment.
     */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void onMembershipEnding(Long groupId, Long userId, Kind kind, Long actorUserId, Long leaderAfterUserId) {
        List<Long> taskIds = taskApi.groupTaskIds(groupId);
        if (taskIds.isEmpty()) {
            return;
        }
        Instant now = now();
        for (Long assignmentId : repository.findActiveIdsByTasksAndAssignee(taskIds, userId)) {
            TaskAssignment assignment = lockAssignment(assignmentId);
            if (!ACTIVE_STATUSES.contains(assignment.getStatus())) {
                continue;
            }
            int seq = endAssignment(assignment, groupId, REASON_MEMBERSHIP_ENDED, null, actorUserId, now,
                    "MEMBERSHIP_ENDED", null, null);
            if (kind == Kind.REMOVED) {
                notifyEvent(userId, assignment, seq, NotificationType.ASSIGNMENT_MEMBERSHIP_ENDED,
                        "Giao việc đã kết thúc", "Bạn không còn là thành viên nhóm nên giao việc đã kết thúc.");
            } else {
                // TGE-05: the LEADER after the leave (the successor when the LEADER leaves), not the leaver.
                Optional.ofNullable(leaderAfterUserId).filter(leaderId -> !leaderId.equals(userId))
                        .ifPresent(leaderId -> notifyEvent(leaderId, assignment, seq,
                                NotificationType.ASSIGNMENT_MEMBERSHIP_ENDED, "Giao việc đã kết thúc",
                                "Một thành viên đã rời nhóm nên giao việc của họ đã kết thúc."));
            }
        }
    }

    // ------------------------------------------------------------------------------------------- AssignmentApi

    @Override
    @Transactional(readOnly = true)
    public Set<Long> acceptedTaskIds(Long userId) {
        return Set.copyOf(eligibleAssignmentsByTask(userId).keySet());
    }

    @Override
    @Transactional(readOnly = true)
    public Map<Long, EligibleAssignment> eligibleAssignmentsByTask(Long userId) {
        if (userId == null) {
            return Map.of();
        }
        List<TaskAssignment> accepted = repository.findAcceptedCandidates(userId);
        if (accepted.isEmpty()) {
            return Map.of();
        }
        // D18/WP-3: group work counts only while the user is an ACTIVE member whose current admission began no
        // later than the assignment; an earlier-admission row (rejoin) and a legacy-ambiguous row never count.
        Map<Long, Instant> joinedByGroup = groupAccessApi.activeJoinedAtByGroup(userId);
        Map<Long, TaskSummary> summaries = taskApi.summaries(
                accepted.stream().map(TaskAssignment::getTaskId).toList()).stream()
                .collect(Collectors.toMap(TaskSummary::taskId, Function.identity()));
        Map<Long, EligibleAssignment> result = new HashMap<>();
        for (TaskAssignment a : accepted) {
            TaskSummary task = summaries.get(a.getTaskId());
            Instant joinedAt = task == null || task.groupId() == null ? null : joinedByGroup.get(task.groupId());
            if (joinedAt != null && admissionOk(a, joinedAt)) {
                result.put(a.getTaskId(), new EligibleAssignment(a.getId(), a.getTaskId(), a.getBudgetMinutes()));
            }
        }
        return Map.copyOf(result);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public Map<Long, ConfirmLock> lockForConfirm(Long ownerUserId, Collection<Long> groupIds,
                                                 Collection<Long> assignmentIds) {
        groupAccessApi.lockGroupsShared(groupIds);
        Map<Long, ConfirmLock> result = new HashMap<>();
        for (Long id : new TreeSet<>(assignmentIds)) {
            Optional<TaskAssignment> locked = repository.findByIdForShare(id);
            if (locked.isEmpty()) {
                continue;
            }
            TaskAssignment a = locked.get();
            entityManager.refresh(a);
            boolean eligible = false;
            if (a.getAssigneeUserId().equals(ownerUserId) && a.getStatus() == AssignmentStatus.ACCEPTED) {
                Optional<Long> groupId = taskApi.findActiveGroupTaskGroupId(a.getTaskId());
                Optional<Instant> joinedAt = groupId.flatMap(g -> groupAccessApi.activeJoinedAt(g, ownerUserId));
                eligible = joinedAt.isPresent() && admissionOk(a, joinedAt.get());
            }
            result.put(id, new ConfirmLock(id, a.getTaskId(), eligible, a.getBudgetMinutes()));
        }
        return result;
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public Optional<ReminderRecipient> lockReminderRecipient(Long taskId) {
        Optional<Long> groupId = taskApi.findActiveGroupTaskGroupId(taskId);
        if (groupId.isEmpty()) {
            return Optional.empty();
        }
        // Lock order: group FOR SHARE, then the assignment FOR SHARE (the task row comes after, in the caller).
        groupAccessApi.lockGroupsShared(List.of(groupId.get()));
        Optional<Long> assignmentId = repository.findActiveIdByTaskId(taskId);
        if (assignmentId.isEmpty()) {
            return Optional.empty();
        }
        Optional<TaskAssignment> locked = repository.findByIdForShare(assignmentId.get());
        if (locked.isEmpty()) {
            return Optional.empty();
        }
        TaskAssignment a = locked.get();
        entityManager.refresh(a);
        if (a.getStatus() != AssignmentStatus.ACCEPTED) {
            return Optional.empty();
        }
        Optional<Instant> joinedAt = groupAccessApi.activeJoinedAt(groupId.get(), a.getAssigneeUserId());
        if (joinedAt.isEmpty() || !admissionOk(a, joinedAt.get())) {
            return Optional.empty();
        }
        return Optional.of(new ReminderRecipient(a.getId(), a.getAssigneeUserId()));
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void lockForSessionCompletion(Long assignmentId, Long ownerUserId, Long taskId, Instant sessionEndAt) {
        Long groupId = groupOfAssignment(assignmentId);
        groupAccessApi.lockGroupsShared(List.of(groupId));
        TaskAssignment a = lockAssignment(assignmentId);
        boolean sameScope = a.getAssigneeUserId().equals(ownerUserId) && a.getTaskId().equals(taskId)
                && !a.isLegacyAmbiguous();
        boolean eligibleThen;
        if (a.getStatus() == AssignmentStatus.ACCEPTED) {
            // Open: eligible now means eligible when the session ended (the admission cannot have changed).
            Optional<Instant> joinedAt = groupAccessApi.activeJoinedAt(groupId, ownerUserId);
            eligibleThen = joinedAt.isPresent() && admissionOk(a, joinedAt.get());
        } else if (a.getStatus() == AssignmentStatus.REVOKED) {
            // Terminal: only a known end time at or after the session end proves it was eligible; an unknown end
            // time (rows ended before it was recorded) cannot establish it.
            eligibleThen = a.getEndedAt() != null && !sessionEndAt.isAfter(a.getEndedAt());
        } else {
            eligibleThen = false;
        }
        if (!sameScope || !eligibleThen) {
            throw new AppException(ErrorCode.DATA_CONFLICT,
                    "The assignment of this session cannot be shown to have been eligible when it ended");
        }
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void recordSessionCompleted(Long assignmentId, Long sessionId, int sessionMinutes, Long actorUserId,
                                       Instant now) {
        // The row is already locked FOR UPDATE and managed by lockForSessionCompletion in this transaction.
        TaskAssignment a = repository.findById(assignmentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        int seq = a.nextLifecycleSeq();
        recordHistory(new AssignmentHistory(assignmentId, seq, a.getTaskId(), groupOf(a), a.getAssigneeUserId(),
                "SESSION_COMPLETED", now)
                .actor(actorUserId)
                .minutes(a.getBudgetMinutes(), scheduleApi.completedMinutes(assignmentId))
                .session(sessionId, sessionMinutes));
        repository.saveAndFlush(a);
    }

    // --------------------------------------------------------------------------------------------- internals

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

    private static String requireReason(String reason) {
        if (reason == null || reason.isBlank()) {
            throw new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(),
                    Map.of("reason", "must not be blank"));
        }
        return reason.strip();
    }

    /** 404 for a missing assignment or a deleted task; scalar reads only, so no entity is managed before locks. */
    private Long groupOfAssignment(Long assignmentId) {
        Long taskId = repository.findTaskIdById(assignmentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        return taskApi.findActiveGroupTaskGroupId(taskId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
    }

    private Long groupOf(TaskAssignment assignment) {
        return taskApi.findActiveGroupTaskGroupId(assignment.getTaskId()).orElse(null);
    }

    /** The assignment row FOR UPDATE, re-read so a copy managed before the lock cannot hide a committed change. */
    private TaskAssignment lockAssignment(Long assignmentId) {
        TaskAssignment assignment = repository.findByIdForUpdate(assignmentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        entityManager.refresh(assignment);
        return assignment;
    }

    /**
     * The single assignee guard of accept, decline and AS-03, in the WP-3 lock order: the group FOR SHARE with the
     * membership read after it (D18; former member: 403), then the assignment FOR UPDATE. 404 missing assignment or
     * deleted task; 403 not the assignee or no longer an ACTIVE member. The caller then checks the status (409).
     */
    private TaskAssignment lockForAssigneeInActiveGroup(Long callerId, Long assignmentId) {
        return lockForAssigneeInActiveGroup(callerId, assignmentId, false);
    }

    /**
     * The group FOR SHARE (or FOR UPDATE when {@code exclusive}: a parent's completion, A′), then the ACTIVE
     * membership read after the lock, then the assignment FOR UPDATE; 403 when the caller is not its assignee.
     */
    private TaskAssignment lockForAssigneeInActiveGroup(Long callerId, Long assignmentId, boolean exclusive) {
        Long groupId = groupOfAssignment(assignmentId);
        if (exclusive) {
            groupAccessApi.lockGroupExclusive(groupId);
            groupAccessApi.requireMember(groupId, callerId);
        } else {
            groupAccessApi.requireMemberLocked(groupId, callerId);
        }
        TaskAssignment assignment = lockAssignment(assignmentId);
        if (!assignment.getAssigneeUserId().equals(callerId)) {
            throw new AppException(ErrorCode.FORBIDDEN);
        }
        return assignment;
    }

    /** Eligibility of an open assignment against the assignee's current admission to the task's group. */
    private boolean eligibleAdmission(TaskAssignment assignment) {
        Optional<Long> groupId = taskApi.findActiveGroupTaskGroupId(assignment.getTaskId());
        return groupId.flatMap(g -> groupAccessApi.activeJoinedAt(g, assignment.getAssigneeUserId()))
                .map(joinedAt -> admissionOk(assignment, joinedAt))
                .orElse(false);
    }

    /** Not legacy-ambiguous, and created in the assignee's current admission (a rejoin resets joined_at). */
    private static boolean admissionOk(TaskAssignment assignment, Instant joinedAt) {
        return !assignment.isLegacyAmbiguous() && !assignment.getCreatedAt().isBefore(joinedAt);
    }

    /**
     * True when the scope of this assignment's legacy sessions (assignment_id NULL) is certain: it is the only
     * assignment row the owner ever had for the task and it is not legacy-ambiguous. Read under the assignment lock.
     */
    private boolean legacyScopeVerifiable(TaskAssignment assignment) {
        return !assignment.isLegacyAmbiguous()
                && repository.countByTaskIdAndAssigneeUserId(assignment.getTaskId(), assignment.getAssigneeUserId()) == 1;
    }

    private TaskSummary currentTask(Long taskId) {
        return taskApi.summaries(List.of(taskId)).stream().findFirst()
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
    }

    /**
     * Ends a PENDING/ACCEPTED assignment: invalidates its schedule (owner lock, proposal, session rows), marks it REVOKED with the terminal
     * reason, and appends the history row. Returns the new lifecycle_seq. The caller holds the group and the
     * assignment row locks.
     */
    private int endAssignment(TaskAssignment assignment, Long groupId, String reasonCode, String reasonText,
                              Long actorUserId, Instant now, String eventType, TaskSummary taskBefore,
                              TaskSummary taskAfter) {
        AssignmentStatus from = assignment.getStatus();
        ScheduleApi.SessionInvalidation invalidation = scheduleApi.invalidateForEndedAssignment(
                assignment.getId(), assignment.getTaskId(), assignment.getAssigneeUserId(),
                legacyScopeVerifiable(assignment), now, reasonCode);
        assignment.end(reasonCode, reasonText, actorUserId, now);
        int seq = assignment.nextLifecycleSeq();
        AssignmentHistory history = new AssignmentHistory(assignment.getId(), seq, assignment.getTaskId(), groupId,
                assignment.getAssigneeUserId(), eventType, now)
                .status(from.name(), AssignmentStatus.REVOKED.name())
                .actor(actorUserId)
                .reason(reasonCode, reasonText)
                .minutes(assignment.getBudgetMinutes(), scheduleApi.completedMinutes(assignment.getId()))
                .invalidation(invalidation.cancelled(), invalidation.legacyCancelled(), invalidation.legacySkipped());
        if (taskBefore != null && taskAfter != null) {
            history.task(taskBefore.status().name(), taskAfter.status().name(), taskAfter.version());
        }
        recordHistory(history);
        repository.saveAndFlush(assignment);
        return seq;
    }

    private void recordHistory(AssignmentHistory history) {
        // WP-6a: the names as they are when the event happens (a later rename or delete must not rewrite history).
        if (history.getTaskTitle() == null) {
            String title = taskApi.summaries(List.of(history.getTaskId())).stream().findFirst()
                    .map(TaskSummary::title).orElse(null);
            String groupName = history.getGroupId() == null ? null
                    : groupAccessApi.groupName(history.getGroupId()).orElse(null);
            history.snapshot(title, groupName);
        }
        historyRepository.saveAndFlush(history);
    }

    private void notifyAssignee(TaskAssignment assignment, NotificationType type, String title, String content) {
        notifyEvent(assignment.getAssigneeUserId(), assignment, assignment.getLifecycleSeq(), type, title, content);
    }

    /**
     * Event identity {@code TYPE:TASK_ASSIGNMENT:<assignmentId>:<lifecycle_seq>}: every transition has its own
     * seq, so complete/reopen cycles stay distinct, and a retried delivery of one transition is a no-op. The
     * reference stays the assignment, so the notification remains navigable. The text carries no reasons.
     */
    private void notifyEvent(Long recipientUserId, TaskAssignment assignment, int seq, NotificationType type,
                             String title, String content) {
        notificationApi.notifyEvent(recipientUserId, type, title, content, REFERENCE_TYPE, assignment.getId(),
                type.name() + ":" + REFERENCE_TYPE + ":" + assignment.getId() + ":" + seq);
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
        // Microseconds, like the TIMESTAMPTZ column: the value returned now equals the value read back later.
        return Instant.now(clock).truncatedTo(java.time.temporal.ChronoUnit.MICROS);
    }

    private static AssignmentTaskSummary toTaskSummary(TaskSummary task) {
        return task == null ? null : new AssignmentTaskSummary(
                task.taskId(),
                task.groupId(),
                task.title(),
                task.deadline(),
                task.priority() == null ? null : task.priority().name(),
                task.status() == null ? null : task.status().name(),
                task.version());
    }

    private static AssignmentResponse toResponse(TaskAssignment a, TaskSummary task) {
        return new AssignmentResponse(
                a.getId(),
                a.getStatus(),
                a.getAssigneeUserId(),
                a.getAssignedByUserId(),
                a.getDeclineReason(),
                a.getRespondedAt(),
                a.getCreatedAt(),
                toTaskSummary(task),
                a.getBudgetMinutes(),
                a.getEndedAt(),
                a.getEndedReasonCode(),
                a.getEndedReasonText());
    }
}
