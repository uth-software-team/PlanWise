package group16.webapp.modules.schedule.service;

import group16.webapp.common.dto.ConflictErrorDto;
import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.availability.api.AvailabilityApi;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.modules.schedule.api.*;
import group16.webapp.modules.schedule.domain.ScheduleProposal;
import group16.webapp.modules.schedule.domain.ScheduleSession;
import group16.webapp.modules.schedule.dto.ConfirmPreviewResponse;
import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.schedule.dto.GenerateScheduleRequest;
import group16.webapp.modules.schedule.dto.ProposalBatchResponse;
import group16.webapp.modules.schedule.dto.SessionEditRequest;
import group16.webapp.modules.schedule.engine.ConstraintValidator;
import group16.webapp.modules.schedule.engine.SchedulingEngine;
import group16.webapp.modules.schedule.engine.SlotCalculator;
import group16.webapp.modules.schedule.repository.ScheduleProposalRepository;
import group16.webapp.modules.schedule.repository.ScheduleSessionRepository;
import group16.webapp.modules.task.api.SchedulableTask;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskSummary;
import jakarta.persistence.EntityManager;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class ScheduleService implements ScheduleApi {

    private static final List<SessionStatus> COMMITTED_STATUSES = List.of(SessionStatus.CONFIRMED, SessionStatus.COMPLETED);

    /** Cancel reason codes of sessions/proposals (V18 cancel_reason). */
    static final String CANCEL_SUPERSEDED = "SUPERSEDED";
    static final String CANCEL_DISCARDED = "USER_DISCARDED";
    /** E2: a draft session that was not chosen at Confirm; a committed session replaced by a chosen one. */
    static final String CANCEL_NOT_SELECTED = "NOT_SELECTED";
    static final String CANCEL_REPLACED = "REPLACED";

    private final ScheduleProposalRepository proposalRepository;
    private final ScheduleSessionRepository sessionRepository;
    private final ObjectProvider<AvailabilityApi> availabilityApiProvider;
    private final ObjectProvider<TaskApi> taskApiProvider;
    private final ObjectProvider<AssignmentApi> assignmentApiProvider;
    private final ObjectProvider<UserApi> userApiProvider;
    private final ObjectProvider<NotificationApi> notificationApiProvider;
    private final SchedulingEngine schedulingEngine;
    private final ConstraintValidator constraintValidator;
    private final ScheduleRestartCoordinator restartCoordinator;
    private final EntityManager entityManager;

    public ScheduleService(
            ScheduleProposalRepository proposalRepository,
            ScheduleSessionRepository sessionRepository,
            ObjectProvider<AvailabilityApi> availabilityApiProvider,
            ObjectProvider<TaskApi> taskApiProvider,
            ObjectProvider<AssignmentApi> assignmentApiProvider,
            ObjectProvider<UserApi> userApiProvider,
            ObjectProvider<NotificationApi> notificationApiProvider,
            SchedulingEngine schedulingEngine,
            ConstraintValidator constraintValidator,
            ScheduleRestartCoordinator restartCoordinator,
            EntityManager entityManager
    ) {
        this.restartCoordinator = restartCoordinator;
        this.entityManager = entityManager;
        this.proposalRepository = proposalRepository;
        this.sessionRepository = sessionRepository;
        this.availabilityApiProvider = availabilityApiProvider;
        this.taskApiProvider = taskApiProvider;
        this.assignmentApiProvider = assignmentApiProvider;
        this.userApiProvider = userApiProvider;
        this.notificationApiProvider = notificationApiProvider;
        this.schedulingEngine = schedulingEngine;
        this.constraintValidator = constraintValidator;
    }

    // WP-5 collaborators, set by Spring after construction (optional, so hand-built instances in unit tests work).
    private ScheduleOwnerLockService ownerLockService;
    private ScheduleConflictService conflictService;
    private ScheduleImpactService impactService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setConflictSupport(ScheduleOwnerLockService ownerLockService,
                                   ScheduleConflictService conflictService,
                                   ScheduleImpactService impactService) {
        this.ownerLockService = ownerLockService;
        this.conflictService = conflictService;
        this.impactService = impactService;
    }

    void lockOwner(Long ownerUserId) {
        if (ownerLockService != null) {
            ownerLockService.lock(List.of(ownerUserId));
        }
    }

    void resolveConflictsOf(Collection<Long> sessionIds, Instant now) {
        resolveConflicts(sessionIds, now);
    }

    private void resolveConflicts(Collection<Long> sessionIds, Instant now) {
        if (conflictService != null) {
            conflictService.resolveForSessions(sessionIds, now);
        }
    }

    /**
     * Runs in a fresh transaction per attempt (see {@link ScheduleRestartCoordinator}). Takes the owner schedule lock
     * first (task hierarchy F1, PR-T05), then the owner's draft. The writers that take the same lock are Confirm,
     * Fixed Event, availability, timezone, the personal task deadline/estimate update, status change, delete,
     * create-with-parent and move, the manual scheduling commands and the assignment lifecycle invalidation; Generate
     * reads their inputs either before such a write (which then sees and cancels the new draft where it must) or after
     * it commits, never in between. Other writers (a new root task, Accept, assignment create or reassign) do not take
     * the owner lock: Confirm reads every input again under its locks (HC-08). Two Generates of one owner are
     * serialized on the owner lock; the retry on the single-active-draft unique index is only a fallback (no owner
     * lock service wired).
     */
    public ProposalBatchResponse generateProposal(Long userId, GenerateScheduleRequest request) {
        return restartCoordinator.execute(() -> doGenerateProposal(userId, request));
    }

    private ProposalBatchResponse doGenerateProposal(Long userId, GenerateScheduleRequest request) {
        if (!request.windowStart().isBefore(request.windowEnd())
                || DateUtils.exceedsMaxQueryRange(request.windowStart(), request.windowEnd())) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
        // F1 (PR-T05): the owner schedule lock before any input is read (it is the first lock Generate takes, so no
        // rank is crossed): an availability write of this owner that is still open commits first.
        lockOwner(userId);
        AvailabilityApi availabilityApi = availabilityApiProvider.getIfAvailable();
        if (availabilityApi == null || !availabilityApi.hasActiveRule(userId)) {
            throw new AppException(ErrorCode.NO_AVAILABILITY_RULE);
        }

        Instant now = Instant.now();

        // Then the owner's draft before reading any schedule data: a Confirm/Discard that holds it commits first, so
        // the committed sessions read below include a just-confirmed batch. A batch finished meanwhile no longer
        // matches the PROPOSED predicate and is left alone.
        proposalRepository.findActiveForUpdate(userId).ifPresent(existing -> {
            existing.cancel(CANCEL_SUPERSEDED);
            proposalRepository.saveAndFlush(existing);
            List<ScheduleSession> oldSessions = sessionRepository.findByProposalIdOrderByStartAtAsc(existing.getId());
            for (ScheduleSession s : oldSessions) {
                if (s.getStatus() == SessionStatus.PROPOSED) {
                    s.cancel(CANCEL_SUPERSEDED, now);
                }
            }
            sessionRepository.saveAllAndFlush(oldSessions);
        });

        AssignmentApi assignmentApi = assignmentApiProvider.getIfAvailable();
        Map<Long, AssignmentApi.EligibleAssignment> assignmentsByTask =
                assignmentApi != null ? assignmentApi.eligibleAssignmentsByTask(userId) : Map.of();
        Set<Long> acceptedGroupTaskIds = assignmentsByTask.keySet();

        TaskApi taskApi = taskApiProvider.getIfAvailable();
        List<SchedulableTask> allSchedulable = taskApi != null ? taskApi.schedulableTasks(userId, acceptedGroupTaskIds) : List.of();

        List<SchedulableTask> targetTasks = allSchedulable;
        if (request.includeTaskIds() != null && !request.includeTaskIds().isEmpty()) {
            Set<Long> filter = new HashSet<>(request.includeTaskIds());
            targetTasks = allSchedulable.stream()
                    .filter(t -> filter.contains(t.taskId()))
                    .toList();
        }

        Map<Long, Integer> remainingByTask = computeRemainingMinutes(userId, targetTasks, assignmentsByTask);

        List<TimeRange> freeSlots = freeSlots(availabilityApi, userId, request.windowStart(), request.windowEnd());

        ZoneId userZone = resolveUserZone(userId);
        SchedulingEngine.EngineResult result = schedulingEngine.generate(targetTasks, remainingByTask, freeSlots, userZone, now);

        LocalDate weekStart = LocalDate.ofInstant(request.windowStart(), userZone)
                .with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));

        ScheduleProposal proposal = new ScheduleProposal();
        proposal.setUserId(userId);
        proposal.setWeekStart(weekStart);
        proposal.setHorizonStart(request.windowStart());
        proposal.setHorizonEnd(request.windowEnd());
        proposal.setSource(ProposalSource.ENGINE);
        proposal.setStatus(ProposalStatus.PROPOSED);
        proposal = proposalRepository.saveAndFlush(proposal);

        List<ScheduleSession> savedSessions = new ArrayList<>();
        for (SchedulingEngine.PlannedSlot slot : result.slots()) {
            ScheduleSession session = new ScheduleSession();
            session.setProposalId(proposal.getId());
            session.setTaskId(slot.taskId());
            session.setUserId(userId);
            // Exact provenance: the ACCEPTED assignment this group-task session is generated for (null: personal).
            AssignmentApi.EligibleAssignment assignment = assignmentsByTask.get(slot.taskId());
            session.setAssignmentId(assignment == null ? null : assignment.assignmentId());
            session.setStartAt(slot.startAt());
            session.setEndAt(slot.endAt());
            session.setStatus(SessionStatus.PROPOSED);
            savedSessions.add(session);
        }
        savedSessions = sessionRepository.saveAll(savedSessions);

        NotificationApi notificationApi = notificationApiProvider.getIfAvailable();
        if (notificationApi != null) {
            notificationApi.notify(userId, NotificationType.SCHEDULE_PROPOSAL_READY,
                    "Smart schedule proposal ready",
                    "Generated " + savedSessions.size() + " study/work sessions.",
                    "SCHEDULE_PROPOSAL", proposal.getId());
        }

        Map<Long, String> titleMap = fetchTaskTitles(targetTasks.stream().map(SchedulableTask::taskId).toList());
        List<ProposalBatchResponse.UnscheduledTask> unscheduledDtos = result.unscheduled().stream()
                .map(u -> new ProposalBatchResponse.UnscheduledTask(
                        u.taskId(),
                        titleMap.getOrDefault(u.taskId(), "Task #" + u.taskId()),
                        u.reason(),
                        u.missingMinutes()))
                .toList();

        return toBatchResponse(proposal, savedSessions, unscheduledDtos, titleMap);
    }

    /**
     * Free time in {@code [start, end)}: availability rules minus fixed-event occurrences (accepted group events
     * included by the availability module) minus the time committed sessions still occupy. Shared by Generate and
     * {@link #freeIntervals}, so both always agree.
     */
    private List<TimeRange> freeSlots(AvailabilityApi availabilityApi, Long userId, Instant start, Instant end) {
        List<TimeRange> availIntervals = availabilityApi.availableIntervals(userId, start, end);
        List<TimeRange> fixedEvents = availabilityApi.fixedEventOccurrences(userId, start, end);
        List<TimeRange> committedBusy = sessionRepository
                .findByUserIdAndStatusInAndStartAtLessThanAndEndAtGreaterThan(userId, COMMITTED_STATUSES, end, start)
                .stream()
                .map(ScheduleService::busyRange)
                .filter(Objects::nonNull)
                .toList();

        List<TimeRange> allBusy = new ArrayList<>(fixedEvents);
        allBusy.addAll(committedBusy);
        return SlotCalculator.subtractBusy(availIntervals, allBusy);
    }

    @Override
    @Transactional(readOnly = true)
    public List<TimeRange> freeIntervals(Long userId, Instant start, Instant end) {
        if (userId == null || start == null || end == null || !start.isBefore(end)
                || DateUtils.exceedsMaxQueryRange(start, end)) {
            return List.of();
        }
        AvailabilityApi availabilityApi = availabilityApiProvider.getIfAvailable();
        if (availabilityApi == null || !availabilityApi.hasActiveRule(userId)) {
            return List.of();
        }
        List<TimeRange> clipped = new ArrayList<>();
        for (TimeRange slot : SlotCalculator.mergeOverlapping(freeSlots(availabilityApi, userId, start, end))) {
            Instant from = slot.start().isBefore(start) ? start : slot.start();
            Instant to = slot.end().isAfter(end) ? end : slot.end();
            if (from.isBefore(to)) {
                clipped.add(new TimeRange(from, to));
            }
        }
        return clipped;
    }

    @Override
    @Transactional(readOnly = true)
    public List<RankedTask> rankedTasks(Long userId) {
        TaskApi taskApi = taskApiProvider.getIfAvailable();
        if (userId == null || taskApi == null) {
            return List.of();
        }
        AssignmentApi assignmentApi = assignmentApiProvider.getIfAvailable();
        Map<Long, AssignmentApi.EligibleAssignment> assignmentsByTask =
                assignmentApi != null ? assignmentApi.eligibleAssignmentsByTask(userId) : Map.of();
        List<SchedulableTask> tasks = new ArrayList<>(taskApi.schedulableTasks(userId, assignmentsByTask.keySet()));
        Map<Long, Integer> remaining = computeRemainingMinutes(userId, tasks, assignmentsByTask);
        tasks.sort(SchedulingEngine.priorityOrder(remaining));
        return tasks.stream()
                .map(t -> new RankedTask(t.taskId(), t.priority(), t.deadline(),
                        SchedulingEngine.remaining(t, remaining)))
                .toList();
    }

    @Override
    @Transactional(readOnly = true)
    public int proposedSessionCount(Long userId, Instant start, Instant end) {
        if (userId == null || start == null || end == null || !start.isBefore(end)) {
            return 0;
        }
        return Math.toIntExact(sessionRepository.countActiveProposedOverlapping(userId, start, end));
    }

    @Transactional(readOnly = true)
    public ProposalBatchResponse getProposalById(Long userId, Long proposalId) {
        ScheduleProposal proposal = proposalRepository.findByIdAndUserId(proposalId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        List<ScheduleSession> sessions = sessionRepository.findByProposalIdOrderByStartAtAsc(proposal.getId());
        Map<Long, String> titles = fetchTaskTitles(sessions.stream().map(ScheduleSession::getTaskId).toList());
        return toBatchResponse(proposal, sessions, List.of(), titles);
    }

    @Transactional(readOnly = true)
    public Optional<ProposalBatchResponse> getCurrentProposal(Long userId) {
        return proposalRepository.findByUserIdAndStatus(userId, ProposalStatus.PROPOSED)
                .map(proposal -> {
                    List<ScheduleSession> sessions = sessionRepository.findByProposalIdOrderByStartAtAsc(proposal.getId());
                    Map<Long, String> titles = fetchTaskTitles(sessions.stream().map(ScheduleSession::getTaskId).toList());
                    return toBatchResponse(proposal, sessions, List.of(), titles);
                });
    }

    @Transactional
    public ProposalBatchResponse editSession(Long userId, Long sessionId, SessionEditRequest request) {
        // HC-04: startAt < endAt and the same calendar day in the user's timezone (request-level 400).
        if (!SlotCalculator.isWithinOneLocalDay(request.startAt(), request.endAt(), resolveUserZone(userId))) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }

        ScheduleSession session = sessionRepository.findByIdAndUserId(sessionId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));

        if (session.getStatus() != SessionStatus.PROPOSED) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Only PROPOSED sessions can be edited");
        }

        // SA-20: lock the batch row before any session row is written, in the same order as confirm
        // (proposal, then sessions); otherwise edit and confirm deadlock. A change committed while waiting
        // shows up below as a non-PROPOSED status or a new version (409).
        ScheduleProposal proposal = proposalRepository.findByIdAndUserIdForUpdate(session.getProposalId(), userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));

        if (proposal.getStatus() != ProposalStatus.PROPOSED) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Proposal batch is no longer active");
        }

        verifyAndBumpBatchVersion(proposal, request.version());

        // Siblings are read before the edit is applied; the edited session goes last so that cumulative checks
        // (HC-07) are attributed to it. Only the edited session's conflicts block the edit (BR-10).
        List<ScheduleSession> validationOrder = new ArrayList<>(
                sessionRepository.findByProposalIdOrderByStartAtAsc(proposal.getId()).stream()
                        .filter(s -> !Objects.equals(s.getId(), session.getId()))
                        .toList());
        session.setStartAt(request.startAt());
        session.setEndAt(request.endAt());
        validationOrder.add(session);

        // D14: the batch span after the edit bounds the availability expansion below (and at confirm).
        Instant batchStart = validationOrder.stream().map(ScheduleSession::getStartAt).min(Instant::compareTo).orElseThrow();
        Instant batchEnd = validationOrder.stream().map(ScheduleSession::getEndAt).max(Instant::compareTo).orElseThrow();
        if (DateUtils.exceedsMaxQueryRange(batchStart, batchEnd)) {
            // Thrown inside the transaction: the version bump and the new times are rolled back.
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }

        AssignmentApi editAssignmentApi = assignmentApiProvider.getIfAvailable();
        Map<Long, AssignmentApi.EligibleAssignment> editAssignments =
                editAssignmentApi != null ? editAssignmentApi.eligibleAssignmentsByTask(userId) : Map.of();
        List<ConflictErrorDto> conflicts = checkHardConstraints(userId, validationOrder, Instant.now(), editAssignments)
                .conflicts().stream()
                .filter(c -> Objects.equals(c.sessionId(), session.getId()))
                .toList();
        if (!conflicts.isEmpty()) {
            // Thrown inside the transaction: the version bump and the new times are rolled back.
            throw AppException.conflicts(conflicts);
        }

        session.setVersion(session.getVersion() + 1);
        sessionRepository.save(session);

        List<ScheduleSession> allSessions = sessionRepository.findByProposalIdOrderByStartAtAsc(proposal.getId());
        Map<Long, String> titles = fetchTaskTitles(allSessions.stream().map(ScheduleSession::getTaskId).toList());
        return toBatchResponse(proposal, allSessions, List.of(), titles);
    }

    @Transactional
    public ProposalBatchResponse deleteSession(Long userId, Long sessionId, int expectedBatchVersion) {
        if (expectedBatchVersion < 0) {
            throw new AppException(ErrorCode.INVALID_INPUT);
        }

        ScheduleSession session = sessionRepository.findByIdAndUserId(sessionId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));

        if (session.getStatus() != SessionStatus.PROPOSED) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Only PROPOSED sessions can be deleted");
        }

        // SA-20: same lock order as confirm and edit (proposal row first).
        ScheduleProposal proposal = proposalRepository.findByIdAndUserIdForUpdate(session.getProposalId(), userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));

        if (proposal.getStatus() != ProposalStatus.PROPOSED) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Proposal batch is no longer active");
        }

        verifyAndBumpBatchVersion(proposal, expectedBatchVersion);

        sessionRepository.delete(session);
        sessionRepository.flush();

        List<ScheduleSession> remaining = sessionRepository.findByProposalIdOrderByStartAtAsc(proposal.getId());
        Map<Long, String> titles = fetchTaskTitles(remaining.stream().map(ScheduleSession::getTaskId).toList());
        return toBatchResponse(proposal, remaining, List.of(), titles);
    }

    @Transactional
    public void discardProposal(Long userId, Long proposalId, int expectedVersion) {
        // Same row lock as Confirm, Edit and Generate, so Discard and Confirm/Generate of one batch are serialized.
        ScheduleProposal proposal = proposalRepository.findByIdAndUserIdForUpdate(proposalId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));

        if (proposal.getStatus() != ProposalStatus.PROPOSED) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Proposal is already finalized");
        }

        verifyAndBumpBatchVersion(proposal, expectedVersion);

        proposal.cancel(CANCEL_DISCARDED);
        proposalRepository.save(proposal);

        Instant now = Instant.now();
        List<ScheduleSession> sessions = sessionRepository.findByProposalIdOrderByStartAtAsc(proposal.getId());
        for (ScheduleSession s : sessions) {
            if (s.getStatus() == SessionStatus.PROPOSED) {
                s.cancel(CANCEL_DISCARDED, now);
            }
        }
        sessionRepository.saveAll(sessions);
    }

    /** Lock-set key of a batch: the groups of its group tasks and the assignments its sessions carry. */
    private record ConfirmScope(Set<Long> groupIds, Set<Long> assignmentIds) {
        boolean covers(ConfirmScope other) {
            return groupIds.containsAll(other.groupIds) && assignmentIds.containsAll(other.assignmentIds);
        }
    }

    private ConfirmScope scopeOf(Collection<Long> taskIds, Collection<Long> sessionAssignmentIds) {
        Set<Long> groupIds = new TreeSet<>();
        TaskApi taskApi = taskApiProvider.getIfAvailable();
        if (taskApi != null && !taskIds.isEmpty()) {
            for (TaskSummary task : taskApi.summaries(new HashSet<>(taskIds))) {
                if (task.groupId() != null) {
                    groupIds.add(task.groupId());
                }
            }
        }
        Set<Long> assignmentIds = new TreeSet<>();
        for (Long id : sessionAssignmentIds) {
            if (id != null) {
                assignmentIds.add(id);
            }
        }
        return new ConfirmScope(groupIds, assignmentIds);
    }

    private Map<Long, TaskSummary> summariesOf(List<ScheduleSession> sessions) {
        TaskApi taskApi = taskApiProvider.getIfAvailable();
        if (taskApi == null || sessions.isEmpty()) {
            return Map.of();
        }
        List<Long> taskIds = sessions.stream().map(ScheduleSession::getTaskId).distinct().toList();
        return taskApi.summaries(taskIds).stream()
                .collect(Collectors.toMap(TaskSummary::taskId, Function.identity()));
    }

    /**
     * Confirm under the WP-3/WP-5 lock protocol (group, assignments, owner schedule lock, proposal; the task row is read
     * without a lock and the session rows are written at the end), restarted by
     * {@link ScheduleRestartCoordinator} when its lock set must grow. Sessions are read once without locks only to
     * discover the immutable scope (task group, session assignment_id); everything that decides the outcome
     * (status, version, eligibility, inputs, remaining minutes) is read again under the locks.
     */
    public ProposalBatchResponse confirmProposal(Long userId, Long proposalId, ConfirmRequest request) {
        return restartCoordinator.execute(() -> doConfirmProposal(userId, proposalId, request));
    }

    private ProposalBatchResponse doConfirmProposal(Long userId, Long proposalId, ConfirmRequest request) {
        if (!proposalRepository.existsByIdAndUserId(proposalId, userId)) {
            throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
        }
        // Discovery reads scalars only: no entity may be managed before the locking reads below.
        List<ScheduleSessionRepository.SessionScope> discovered = sessionRepository.findScopeByProposalId(proposalId);
        ConfirmScope scope = scopeOf(
                discovered.stream().map(ScheduleSessionRepository.SessionScope::getTaskId).toList(),
                discovered.stream().map(ScheduleSessionRepository.SessionScope::getAssignmentId).toList());

        // Ranks 1 and 2: groups FOR SHARE, then assignments FOR SHARE, each in ascending id order.
        AssignmentApi assignmentApi = assignmentApiProvider.getIfAvailable();
        Map<Long, AssignmentApi.ConfirmLock> locks = assignmentApi != null
                && (!scope.groupIds().isEmpty() || !scope.assignmentIds().isEmpty())
                ? assignmentApi.lockForConfirm(userId, scope.groupIds(), scope.assignmentIds())
                : Map.of();

        // Rank 2b (WP-5): the owner schedule lock, after the group and assignment locks and before the proposal. A
        // Fixed Event, availability, timezone or deadline/estimate write of this owner holds it while it writes and
        // revalidates, so the two commit orders are decided here, with or without a draft.
        lockOwner(userId);

        // Everything read so far (task rows of the discovery) may predate the locks just taken: drop it, so every
        // read below hits the database again and sees what the writers that held the locks committed.
        entityManager.clear();

        // Rank 3: the proposal. A concurrent confirm of the same batch waits here, then sees the committed status.
        ScheduleProposal proposal = proposalRepository.findByIdAndUserIdForUpdate(proposalId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));

        if (proposal.getStatus() != ProposalStatus.PROPOSED) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Only PROPOSED batches can be confirmed");
        }

        verifyAndBumpBatchVersion(proposal, request.version());

        List<ScheduleSession> all = sessionRepository.findByProposalIdOrderByStartAtAsc(proposal.getId());
        if (all.isEmpty()) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Cannot confirm an empty schedule proposal");
        }
        if (!scope.covers(scopeOf(all.stream().map(ScheduleSession::getTaskId).toList(),
                all.stream().map(ScheduleSession::getAssignmentId).toList()))) {
            // The batch needs a lock this attempt does not hold (an earlier rank): release everything and restart.
            throw new ScheduleRestartCoordinator.RestartRequired();
        }

        // E2: the chosen subset (absent = the whole batch, the legacy meaning) and the explicit replacements.
        List<ScheduleSession> sessions = selectSessions(all, request);
        Set<Long> selectedIds = sessions.stream().map(ScheduleSession::getId).collect(Collectors.toSet());
        List<ScheduleSession> unselected = all.stream().filter(s -> !selectedIds.contains(s.getId())).toList();
        Map<Long, TaskSummary> taskSummaries = summariesOf(sessions);
        for (ScheduleSession s : sessions) {
            TaskSummary task = taskSummaries.get(s.getTaskId());
            if (task != null && task.groupId() != null && s.getAssignmentId() == null) {
                // A group-task session whose assignment cannot be established (created before V18): never
                // confirmed on a guess; the owner generates a fresh batch.
                throw new AppException(ErrorCode.DATA_CONFLICT,
                        "This draft predates assignment tracking. Generate a new schedule proposal");
            }
        }

        // Rank 5: the committed sessions to replace, locked by id ascending, after the proposal.
        Instant now = Instant.now();
        Map<Long, ScheduleSession> targets = lockReplacementTargets(userId, request, sessions, now);

        // Eligibility read under the locks: a session's assignment must be eligible and belong to its task.
        Map<Long, AssignmentApi.EligibleAssignment> eligible = new HashMap<>();
        for (ScheduleSession s : sessions) {
            AssignmentApi.ConfirmLock lock = s.getAssignmentId() == null ? null : locks.get(s.getAssignmentId());
            if (lock != null && lock.eligible() && Objects.equals(lock.taskId(), s.getTaskId())) {
                eligible.put(s.getTaskId(),
                        new AssignmentApi.EligibleAssignment(lock.assignmentId(), lock.taskId(), lock.budgetMinutes()));
            }
        }

        HardConstraintCheck check = checkHardConstraints(userId, sessions, now, eligible, targets.keySet());
        if (!check.conflicts().isEmpty()) {
            throw AppException.conflicts(check.conflicts());
        }
        Map<Long, TaskSummary> summaryMap = check.summaries();

        Instant confirmedAt = Instant.now();
        proposal.setStatus(ProposalStatus.CONFIRMED);
        proposal.setConfirmedAt(confirmedAt);
        proposalRepository.save(proposal);

        List<ProposalBatchResponse.ReplacedSession> replaced = new ArrayList<>();
        Map<Long, Long> replacedBy = new HashMap<>();
        if (request.replacements() != null) {
            for (ConfirmRequest.Replacement r : request.replacements()) {
                replacedBy.put(r.replacesSessionId(), r.proposedSessionId());
            }
        }
        for (ScheduleSession target : targets.values()) {
            ScheduleSession replacement = sessions.stream()
                    .filter(s -> Objects.equals(s.getId(), replacedBy.get(target.getId()))).findFirst().orElseThrow();
            replaced.add(new ProposalBatchResponse.ReplacedSession(target.getId(), target.getTaskId(),
                    target.getStartAt(), target.getEndAt(), replacement.getId(), replacement.getStartAt(),
                    replacement.getEndAt()));
            target.cancel(CANCEL_REPLACED, confirmedAt);
            target.setVersion(target.getVersion() + 1);
        }
        if (!targets.isEmpty()) {
            sessionRepository.saveAllAndFlush(targets.values());
            resolveConflicts(targets.keySet(), confirmedAt);
        }
        for (ScheduleSession s : sessions) {
            s.setStatus(SessionStatus.CONFIRMED);
        }
        for (ScheduleSession s : unselected) {
            s.cancel(CANCEL_NOT_SELECTED, confirmedAt);
        }
        sessionRepository.saveAll(unselected);
        sessions = sessionRepository.saveAll(sessions);

        Map<Long, String> titleMap = new HashMap<>(fetchTaskTitles(all.stream().map(ScheduleSession::getTaskId).toList()));
        titleMap.putAll(summaryMap.values().stream()
                .collect(Collectors.toMap(TaskSummary::taskId, TaskSummary::title, (a, b) -> a)));

        List<ScheduleSession> shown = new ArrayList<>(all);
        shown.sort(Comparator.comparing(ScheduleSession::getStartAt));
        ProposalBatchResponse base = toBatchResponse(proposal, shown,
                unselected.stream().map(u -> new ProposalBatchResponse.UnscheduledTask(u.getTaskId(),
                        titleMap.getOrDefault(u.getTaskId(), "Task #" + u.getTaskId()), UnscheduledReason.NOT_SELECTED,
                        SlotCalculator.minutesBetween(u.getStartAt(), u.getEndAt()))).toList(), titleMap);
        return new ProposalBatchResponse(base.proposalId(), base.version(), base.status(), base.horizonStart(),
                base.horizonEnd(), base.sessions(), base.unscheduledTasks(), base.createdAt(), base.confirmedAt(), replaced);
    }

    /**
     * The draft sessions a Confirm applies to. {@code sessionIds} absent = every session (legacy callers); an explicit
     * empty list is 400, never "all"; a duplicate is 400; an id that is not in this draft is 404 (no existence leak).
     */
    private List<ScheduleSession> selectSessions(List<ScheduleSession> all, ConfirmRequest request) {
        if (request.sessionIds() == null) {
            if (request.replacements() != null && !request.replacements().isEmpty()) {
                throw new AppException(ErrorCode.INVALID_INPUT, "Replacements need an explicit session selection");
            }
            return all;
        }
        if (request.sessionIds().isEmpty()) {
            throw new AppException(ErrorCode.INVALID_INPUT, "Select at least one session to confirm");
        }
        Set<Long> wanted = new HashSet<>(request.sessionIds());
        if (wanted.size() != request.sessionIds().size()) {
            throw new AppException(ErrorCode.INVALID_INPUT, "A session is selected more than once");
        }
        List<ScheduleSession> chosen = all.stream().filter(s -> wanted.contains(s.getId())).toList();
        if (chosen.size() != wanted.size()) {
            throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
        }
        return chosen;
    }

    /**
     * Validates and locks the committed sessions named by the replacements. Each target must be the caller's CONFIRMED
     * session of the same task and assignment as its replacement, not started, at the version the user previewed; each
     * replacement must be a chosen draft session. Anything else fails the whole Confirm.
     */
    private Map<Long, ScheduleSession> lockReplacementTargets(Long userId, ConfirmRequest request,
                                                              List<ScheduleSession> chosen, Instant now) {
        List<ConfirmRequest.Replacement> replacements = request.replacements();
        if (replacements == null || replacements.isEmpty()) {
            return Map.of();
        }
        Map<Long, ScheduleSession> chosenById = chosen.stream()
                .collect(Collectors.toMap(ScheduleSession::getId, Function.identity()));
        Set<Long> drafts = new HashSet<>();
        Set<Long> targetIds = new TreeSet<>();
        for (ConfirmRequest.Replacement r : replacements) {
            if (!chosenById.containsKey(r.proposedSessionId()) || !drafts.add(r.proposedSessionId())
                    || !targetIds.add(r.replacesSessionId())) {
                throw new AppException(ErrorCode.INVALID_INPUT,
                        "Each replacement must name a different chosen draft session and a different committed session");
            }
        }
        Map<Long, ScheduleSession> locked = new LinkedHashMap<>();
        for (Long id : targetIds) {
            locked.put(id, sessionRepository.findByIdAndUserIdForUpdate(id, userId)
                    .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND)));
        }
        for (ConfirmRequest.Replacement r : replacements) {
            ScheduleSession target = locked.get(r.replacesSessionId());
            ScheduleSession draft = chosenById.get(r.proposedSessionId());
            if (target.getStatus() != SessionStatus.CONFIRMED || !target.getStartAt().isAfter(now)) {
                throw new AppException(ErrorCode.DATA_CONFLICT,
                        "Only a CONFIRMED session that has not started can be replaced");
            }
            if (!Objects.equals(target.getVersion(), r.replacesSessionVersion())) {
                throw new AppException(ErrorCode.STALE_VERSION);
            }
            if (!Objects.equals(target.getTaskId(), draft.getTaskId())
                    || !Objects.equals(target.getAssignmentId(), draft.getAssignmentId())) {
                throw new AppException(ErrorCode.INVALID_INPUT,
                        "A session can only be replaced by a session of the same task");
            }
        }
        return locked;
    }

    /**
     * Read-only preview of a Confirm (E2): the chosen sessions, each replacement as old time to new time, the draft
     * sessions that would be left out and every constraint the confirm would fail on. Takes no locks and writes
     * nothing; the real Confirm checks everything again under the locks.
     */
    @Transactional(readOnly = true)
    public ConfirmPreviewResponse previewConfirm(Long userId, Long proposalId, ConfirmRequest request) {
        ScheduleProposal proposal = proposalRepository.findByIdAndUserId(proposalId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        if (proposal.getStatus() != ProposalStatus.PROPOSED) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Only PROPOSED batches can be confirmed");
        }
        if (!Objects.equals(proposal.getVersion(), request.version())) {
            throw new AppException(ErrorCode.STALE_VERSION);
        }
        List<ScheduleSession> all = sessionRepository.findByProposalIdOrderByStartAtAsc(proposal.getId());
        if (all.isEmpty()) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Cannot confirm an empty schedule proposal");
        }
        List<ScheduleSession> chosen = selectSessions(all, request);
        Set<Long> chosenIds = chosen.stream().map(ScheduleSession::getId).collect(Collectors.toSet());
        Instant now = Instant.now();

        Map<Long, ScheduleSession> targets = new LinkedHashMap<>();
        Map<Long, ScheduleSession> chosenById = chosen.stream()
                .collect(Collectors.toMap(ScheduleSession::getId, Function.identity()));
        List<ProposalBatchResponse.ReplacedSession> replaced = new ArrayList<>();
        if (request.replacements() != null) {
            for (ConfirmRequest.Replacement r : request.replacements()) {
                ScheduleSession draft = chosenById.get(r.proposedSessionId());
                ScheduleSession target = sessionRepository.findByIdAndUserId(r.replacesSessionId(), userId).orElse(null);
                if (draft == null || target == null || targets.putIfAbsent(target.getId(), target) != null) {
                    throw new AppException(ErrorCode.INVALID_INPUT,
                            "Each replacement must name a different chosen draft session and a committed session");
                }
                if (target.getStatus() != SessionStatus.CONFIRMED || !target.getStartAt().isAfter(now)) {
                    throw new AppException(ErrorCode.DATA_CONFLICT,
                            "Only a CONFIRMED session that has not started can be replaced");
                }
                if (!Objects.equals(target.getVersion(), r.replacesSessionVersion())) {
                    throw new AppException(ErrorCode.STALE_VERSION);
                }
                if (!Objects.equals(target.getTaskId(), draft.getTaskId())
                        || !Objects.equals(target.getAssignmentId(), draft.getAssignmentId())) {
                    throw new AppException(ErrorCode.INVALID_INPUT,
                            "A session can only be replaced by a session of the same task");
                }
                replaced.add(new ProposalBatchResponse.ReplacedSession(target.getId(), target.getTaskId(),
                        target.getStartAt(), target.getEndAt(), draft.getId(), draft.getStartAt(), draft.getEndAt()));
            }
        }
        AssignmentApi assignmentApi = assignmentApiProvider.getIfAvailable();
        Map<Long, AssignmentApi.EligibleAssignment> eligible =
                assignmentApi != null ? assignmentApi.eligibleAssignmentsByTask(userId) : Map.of();
        HardConstraintCheck check = checkHardConstraints(userId, chosen, now, eligible, targets.keySet());
        Map<Long, String> titles = fetchTaskTitles(all.stream().map(ScheduleSession::getTaskId).toList());
        Function<ScheduleSession, ProposalBatchResponse.ProposedSession> view = s ->
                new ProposalBatchResponse.ProposedSession(s.getId(), s.getTaskId(),
                        titles.getOrDefault(s.getTaskId(), "Task #" + s.getTaskId()), s.getStartAt(), s.getEndAt(),
                        s.getStatus(), s.getVersion());
        return new ConfirmPreviewResponse(proposal.getId(), proposal.getVersion(), check.conflicts().isEmpty(),
                chosen.stream().map(view).toList(), replaced,
                all.stream().filter(s -> !chosenIds.contains(s.getId())).map(view).toList(),
                check.conflicts());
    }

    /**
     * Explicit completion of one CONFIRMED session by its owner, before its start, while it is in progress or after
     * it ended. {@code completed_at} is the time of the action; the planned start and end are kept, the full planned
     * duration is credited once to the session's original assignment (completed session duration, not measured work
     * time), and the part after {@code completed_at} stops occupying time ({@link #busyRange}). The task status is
     * not changed. Lock order: group SHARE, assignment FOR UPDATE (lifecycle_seq is incremented), session FOR UPDATE.
     * Task completion does not block it: a past session is judged by the assignment's state at the session's end
     * (open, or terminal with a known end time at or after it). A group-task session without assignment_id cannot
     * be judged and fails closed with 409.
     */
    @Transactional
    public ProposalBatchResponse.ProposedSession completeSession(Long userId, Long sessionId, int expectedVersion) {
        // Scalar discovery: no session entity is managed before the locking read below.
        ScheduleSessionRepository.SessionScope discovered = sessionRepository.findScopeByIdAndUserId(sessionId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));

        TaskApi taskApi = taskApiProvider.getIfAvailable();
        List<TaskSummary> taskSummaries = taskApi != null ? taskApi.summaries(List.of(discovered.getTaskId())) : List.of();
        boolean groupTask = !taskSummaries.isEmpty() && taskSummaries.get(0).groupId() != null;
        AssignmentApi assignmentApi = assignmentApiProvider.getIfAvailable();
        if (discovered.getAssignmentId() != null) {
            if (assignmentApi == null) {
                throw new AppException(ErrorCode.DATA_CONFLICT);
            }
            assignmentApi.lockForSessionCompletion(discovered.getAssignmentId(), userId, discovered.getTaskId(),
                    discovered.getEndAt());
        } else if (groupTask) {
            throw new AppException(ErrorCode.DATA_CONFLICT,
                    "The assignment of this session cannot be established");
        }

        // Owner lock before the session row (WP-5), so a revalidation of this owner never sees it half completed.
        lockOwner(userId);
        ScheduleSession session = sessionRepository.findByIdAndUserIdForUpdate(sessionId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        Instant now = Instant.now();
        if (session.getStatus() != SessionStatus.CONFIRMED
                || !Objects.equals(session.getAssignmentId(), discovered.getAssignmentId())) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Only CONFIRMED sessions can be completed");
        }
        if (!Objects.equals(session.getVersion(), expectedVersion)) {
            throw new AppException(ErrorCode.STALE_VERSION);
        }
        session.complete(now);
        session.setVersion(session.getVersion() + 1);
        ScheduleSession saved = sessionRepository.saveAndFlush(session);
        resolveConflicts(List.of(saved.getId()), now);
        if (saved.getAssignmentId() != null) {
            assignmentApi.recordSessionCompleted(saved.getAssignmentId(), saved.getId(),
                    SlotCalculator.minutesBetween(saved.getStartAt(), saved.getEndAt()), userId, now);
        }
        return new ProposalBatchResponse.ProposedSession(
                saved.getId(), saved.getTaskId(),
                taskSummaries.isEmpty() ? "Task #" + saved.getTaskId() : taskSummaries.get(0).title(),
                saved.getStartAt(), saved.getEndAt(), saved.getStatus(), saved.getVersion());
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public SessionInvalidation invalidateForEndedAssignment(Long assignmentId, Long taskId, Long ownerUserId,
                                                            boolean legacyScopeVerifiable, Instant now, String reason) {
        // Owner lock (WP-5) first, then the owner's draft and the session rows (the caller holds the group and
        // assignment locks).
        lockOwner(ownerUserId);
        Optional<ScheduleProposal> draft = proposalRepository.findActiveForUpdate(ownerUserId);
        int cancelled = 0;
        int legacyCancelled = 0;
        int legacySkipped = 0;
        List<Long> cancelledIds = new ArrayList<>();

        for (ScheduleSession s : sessionRepository.findByAssignmentIdAndStatusAndEndAtGreaterThan(
                assignmentId, SessionStatus.CONFIRMED, now)) {
            s.cancel(reason, now);
            sessionRepository.save(s);
            cancelledIds.add(s.getId());
            cancelled++;
        }

        List<ScheduleSession> legacy = sessionRepository
                .findByUserIdAndTaskIdAndAssignmentIdIsNullAndStatusAndEndAtGreaterThan(
                        ownerUserId, taskId, SessionStatus.CONFIRMED, now);
        if (legacyScopeVerifiable) {
            for (ScheduleSession s : legacy) {
                s.cancel(reason, now);
                sessionRepository.save(s);
                cancelledIds.add(s.getId());
                legacyCancelled++;
            }
        } else {
            legacySkipped = legacy.size();
        }

        if (draft.isPresent()) {
            ScheduleProposal proposal = draft.get();
            List<ScheduleSession> proposed = sessionRepository.findByProposalIdOrderByStartAtAsc(proposal.getId());
            boolean affected = proposed.stream().anyMatch(s -> s.getStatus() == SessionStatus.PROPOSED
                    && (Objects.equals(s.getAssignmentId(), assignmentId)
                    || (legacyScopeVerifiable && s.getAssignmentId() == null && Objects.equals(s.getTaskId(), taskId))));
            if (affected) {
                // The whole draft is invalidated, not only the affected session (WP-3 policy).
                for (ScheduleSession s : proposed) {
                    if (s.getStatus() == SessionStatus.PROPOSED) {
                        s.cancel(reason, now);
                        sessionRepository.save(s);
                        cancelled++;
                    }
                }
                proposal.cancel(reason);
                proposalRepository.save(proposal);
            }
        }
        sessionRepository.flush();
        resolveConflicts(cancelledIds, now);
        return new SessionInvalidation(cancelled, legacyCancelled, legacySkipped);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void lockOwnersForSourceWrite(Collection<Long> ownerUserIds) {
        if (ownerLockService != null) {
            ownerLockService.lock(ownerUserIds);
        }
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void sourcesChanged(Long ownerUserId, ConflictCause cause) {
        if (impactService != null) {
            impactService.revalidate(ownerUserId, cause);
        }
    }

    @Override
    @Transactional(readOnly = true)
    public List<ActiveConflict> activeConflicts(Long userId, Collection<Long> sessionIds) {
        return conflictService == null ? List.of() : conflictService.activeFor(userId, sessionIds);
    }

    @Override
    @Transactional(readOnly = true)
    public int completedMinutes(Long assignmentId) {
        int minutes = 0;
        for (ScheduleSession s : sessionRepository.findByAssignmentIdAndStatusIn(
                assignmentId, List.of(SessionStatus.COMPLETED))) {
            minutes += SlotCalculator.minutesBetween(s.getStartAt(), s.getEndAt());
        }
        return minutes;
    }

    @Transactional(readOnly = true)
    public List<ProposalBatchResponse.ProposedSession> getCalendarSessions(Long userId, Instant start, Instant end) {
        if (!start.isBefore(end)) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
        List<ScheduleSession> sessions = sessionRepository
                .findByUserIdAndStatusInAndStartAtLessThanAndEndAtGreaterThan(userId, COMMITTED_STATUSES, end, start);
        Map<Long, String> titles = fetchTaskTitles(sessions.stream().map(ScheduleSession::getTaskId).toList());
        return sessions.stream()
                .sorted(Comparator.comparing(ScheduleSession::getStartAt))
                .map(s -> new ProposalBatchResponse.ProposedSession(
                        s.getId(),
                        s.getTaskId(),
                        titles.getOrDefault(s.getTaskId(), "Task #" + s.getTaskId()),
                        s.getStartAt(),
                        s.getEndAt(),
                        s.getStatus(),
                        s.getVersion()))
                .toList();
    }

    @Override
    @Transactional(readOnly = true)
    public List<ScheduledSession> committedSessions(Long userId, Instant start, Instant end) {
        if (start == null || end == null || !start.isBefore(end)) {
            return List.of();
        }
        return sessionRepository
                .findByUserIdAndStatusInAndStartAtLessThanAndEndAtGreaterThan(userId, COMMITTED_STATUSES, end, start)
                .stream()
                .map(s -> new ScheduledSession(s.getId(), s.getTaskId(), s.getStartAt(), s.getEndAt(), s.getStatus(),
                        s.getVersion(), s.getCompletedAt()))
                .toList();
    }

    /**
     * The time a committed session still occupies, for scheduling inputs (Generate, Edit, Confirm): its planned
     * interval, shortened to the completion time when the owner completed it early, and nothing at all when it was
     * completed at or before its start. The session itself, its planned times and its credited minutes are untouched.
     */
    static TimeRange busyRange(ScheduleSession s) {
        Instant end = s.getStatus() == SessionStatus.COMPLETED && s.getCompletedAt() != null
                && s.getCompletedAt().isBefore(s.getEndAt()) ? s.getCompletedAt() : s.getEndAt();
        return end.isAfter(s.getStartAt()) ? new TimeRange(s.getStartAt(), end) : null;
    }

    private record HardConstraintCheck(List<ConflictErrorDto> conflicts, Map<Long, TaskSummary> summaries) {}

    /**
     * Re-reads availability, fixed events, committed sessions and task eligibility, then checks HC-01..HC-08 (HC-04 in the
     * user's current timezone) for {@code sessions} (shared by edit, BR-10, and confirm, BR-11).
     */
    private HardConstraintCheck checkHardConstraints(Long userId, List<ScheduleSession> sessions, Instant now,
                                                     Map<Long, AssignmentApi.EligibleAssignment> eligibleByTask) {
        return checkHardConstraints(userId, sessions, now, eligibleByTask, Set.of());
    }

    /** {@code replacedIds}: committed sessions the batch replaces; they neither block time nor use up task minutes. */
    private HardConstraintCheck checkHardConstraints(Long userId, List<ScheduleSession> sessions, Instant now,
                                                     Map<Long, AssignmentApi.EligibleAssignment> eligibleByTask,
                                                     Set<Long> replacedIds) {
        Instant minStart = sessions.stream().map(ScheduleSession::getStartAt).min(Instant::compareTo).orElseThrow();
        Instant maxEnd = sessions.stream().map(ScheduleSession::getEndAt).max(Instant::compareTo).orElseThrow();

        AvailabilityApi availabilityApi = availabilityApiProvider.getIfAvailable();
        List<TimeRange> availIntervals = availabilityApi != null ? availabilityApi.availableIntervals(userId, minStart, maxEnd) : List.of();
        List<TimeRange> fixedEvents = availabilityApi != null ? availabilityApi.fixedEventOccurrences(userId, minStart, maxEnd) : List.of();
        List<TimeRange> existingCommitted = sessionRepository
                .findByUserIdAndStatusInAndStartAtLessThanAndEndAtGreaterThan(userId, COMMITTED_STATUSES, maxEnd, minStart)
                .stream()
                .filter(c -> !replacedIds.contains(c.getId()))
                .map(ScheduleService::busyRange)
                .filter(Objects::nonNull)
                .toList();

        // Group tasks count only through an eligible assignment: Confirm passes the ones read under its locks,
        // Edit the unlocked read of Generate's.
        Set<Long> acceptedGroupIds = eligibleByTask.keySet();

        TaskApi taskApi = taskApiProvider.getIfAvailable();
        List<SchedulableTask> schedulableTasks = taskApi != null ? taskApi.schedulableTasks(userId, acceptedGroupIds) : List.of();
        Set<Long> schedulableTaskIds = schedulableTasks.stream().map(SchedulableTask::taskId).collect(Collectors.toSet());
        Map<Long, Integer> remainingMinutes = computeRemainingMinutes(userId, schedulableTasks, eligibleByTask, replacedIds);

        List<Long> taskIds = sessions.stream().map(ScheduleSession::getTaskId).distinct().toList();
        Map<Long, TaskSummary> summaryMap = taskApi != null
                ? taskApi.summaries(taskIds).stream().collect(Collectors.toMap(TaskSummary::taskId, Function.identity()))
                : Map.of();

        List<ConflictErrorDto> conflicts = constraintValidator.validateBatch(
                sessions, availIntervals, fixedEvents, existingCommitted,
                summaryMap, remainingMinutes, schedulableTaskIds, resolveUserZone(userId), now
        );
        return new HardConstraintCheck(conflicts, summaryMap);
    }

    private void verifyAndBumpBatchVersion(ScheduleProposal proposal, Integer expectedVersion) {
        if (expectedVersion == null || !Objects.equals(proposal.getVersion(), expectedVersion)) {
            throw new AppException(ErrorCode.STALE_VERSION);
        }
        proposal.setVersion(proposal.getVersion() + 1);
    }

    /**
     * Remaining minutes per task. A group task with an eligible assignment that has a scheduling budget (V18) uses
     * {@code budget - CONFIRMED and COMPLETED minutes of that assignment}; CANCELLED and PROPOSED sessions never
     * consume it. Personal tasks and legacy assignments (no budget) keep the task-level rule: estimate minus the
     * owner's CONFIRMED and COMPLETED minutes of that task.
     */
    private Map<Long, Integer> computeRemainingMinutes(Long userId, List<SchedulableTask> tasks,
                                                       Map<Long, AssignmentApi.EligibleAssignment> eligibleByTask) {
        return computeRemainingMinutes(userId, tasks, eligibleByTask, Set.of());
    }

    /** As above, but the {@code exclude}d sessions (one being moved, or being replaced) are not charged. */
    Map<Long, Integer> computeRemainingMinutes(Long userId, List<SchedulableTask> tasks,
                                               Map<Long, AssignmentApi.EligibleAssignment> eligibleByTask,
                                               Set<Long> exclude) {
        if (tasks.isEmpty()) {
            return new HashMap<>();
        }
        // SA-15: only the committed sessions of these tasks, not the user's whole history.
        Set<Long> taskIds = tasks.stream().map(SchedulableTask::taskId).collect(Collectors.toSet());
        Map<Long, Integer> committedMinutesByTask = new HashMap<>();
        for (ScheduleSession s : sessionRepository.findByUserIdAndTaskIdInAndStatusIn(userId, taskIds, COMMITTED_STATUSES)) {
            if (exclude.contains(s.getId())) {
                continue;
            }
            int mins = SlotCalculator.minutesBetween(s.getStartAt(), s.getEndAt());
            committedMinutesByTask.merge(s.getTaskId(), mins, Integer::sum);
        }

        Map<Long, Integer> remaining = new HashMap<>();
        for (SchedulableTask t : tasks) {
            AssignmentApi.EligibleAssignment assignment = eligibleByTask.get(t.taskId());
            if (assignment != null && assignment.budgetMinutes() != null) {
                int charged = 0;
                for (ScheduleSession s : sessionRepository.findByAssignmentIdAndStatusIn(
                        assignment.assignmentId(), COMMITTED_STATUSES)) {
                    if (exclude.contains(s.getId())) {
                        continue;
                    }
                    charged += SlotCalculator.minutesBetween(s.getStartAt(), s.getEndAt());
                }
                remaining.put(t.taskId(), Math.max(0, assignment.budgetMinutes() - charged));
            } else {
                int alreadyScheduled = committedMinutesByTask.getOrDefault(t.taskId(), 0);
                remaining.put(t.taskId(), Math.max(0, t.estimatedDurationMinutes() - alreadyScheduled));
            }
        }
        return remaining;
    }

    Map<Long, String> fetchTaskTitles(Collection<Long> taskIds) {
        TaskApi taskApi = taskApiProvider.getIfAvailable();
        if (taskApi == null || taskIds == null || taskIds.isEmpty()) return Map.of();
        return taskApi.summaries(new HashSet<>(taskIds)).stream()
                .collect(Collectors.toMap(TaskSummary::taskId, TaskSummary::title, (a, b) -> a));
    }

    ZoneId resolveUserZone(Long userId) {
        UserApi userApi = userApiProvider.getIfAvailable();
        if (userApi == null) return ZoneId.of(DateUtils.DEFAULT_TIMEZONE);
        return userApi.findById(userId)
                .map(UserSummary::timezone)
                .filter(DateUtils::isValidTimezone)
                .map(ZoneId::of)
                .orElse(ZoneId.of(DateUtils.DEFAULT_TIMEZONE));
    }

    private ProposalBatchResponse toBatchResponse(
            ScheduleProposal proposal,
            List<ScheduleSession> sessions,
            List<ProposalBatchResponse.UnscheduledTask> unscheduled,
            Map<Long, String> titleMap
    ) {
        List<ProposalBatchResponse.ProposedSession> sessionDtos = sessions.stream()
                .map(s -> new ProposalBatchResponse.ProposedSession(
                        s.getId(),
                        s.getTaskId(),
                        titleMap.getOrDefault(s.getTaskId(), "Task #" + s.getTaskId()),
                        s.getStartAt(),
                        s.getEndAt(),
                        s.getStatus(),
                        s.getVersion()))
                .toList();

        return new ProposalBatchResponse(
                proposal.getId(),
                proposal.getVersion(),
                proposal.getStatus(),
                proposal.getHorizonStart(),
                proposal.getHorizonEnd(),
                sessionDtos,
                unscheduled,
                proposal.getCreatedAt(),
                proposal.getConfirmedAt()
        );
    }
}