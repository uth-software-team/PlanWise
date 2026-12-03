package group16.webapp.modules.schedule.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ConflictCode;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.availability.api.AvailabilityApi;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.schedule.api.SessionSource;
import group16.webapp.modules.schedule.api.SessionStatus;
import group16.webapp.modules.schedule.domain.ScheduleSession;
import group16.webapp.modules.schedule.dto.ManualSessionRequest;
import group16.webapp.modules.schedule.dto.ManualSessionResponse;
import group16.webapp.modules.schedule.dto.ManualSessionResponse.SessionView;
import group16.webapp.modules.schedule.dto.ManualTaskSessionRequest;
import group16.webapp.modules.schedule.dto.SessionMoveRequest;
import group16.webapp.modules.schedule.dto.SessionWarning;
import group16.webapp.modules.schedule.engine.SlotCalculator;
import group16.webapp.modules.schedule.repository.ScheduleSessionRepository;
import group16.webapp.modules.task.api.NewPersonalTaskCommand;
import group16.webapp.modules.task.api.SchedulableTask;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskSummary;
import group16.webapp.modules.task.dto.TaskCreateRequest;
import jakarta.persistence.EntityManager;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * E1: sessions the owner places by hand. The exact valid input is saved; overlap, time outside availability, a time
 * after the deadline and a duration above what is left are returned as advisory {@link SessionWarning}s and never
 * stop the save. Authorization, task eligibility, session state, the time range and the version are still enforced.
 *
 * <p>Lock order (docs/db/schedule-lock-order.md): group SHARE, assignment SHARE ({@code lockForConfirm}), owner
 * schedule lock, session row. A MANUAL session has no draft, so no proposal row is taken.
 */
@Service
public class ManualScheduleService {

    private final ScheduleSessionRepository sessionRepository;
    private final ScheduleService core;
    private final ObjectProvider<AvailabilityApi> availabilityApiProvider;
    private final ObjectProvider<TaskApi> taskApiProvider;
    private final ObjectProvider<AssignmentApi> assignmentApiProvider;
    private final EntityManager entityManager;

    public ManualScheduleService(ScheduleSessionRepository sessionRepository,
                                 ScheduleService core,
                                 ObjectProvider<AvailabilityApi> availabilityApiProvider,
                                 ObjectProvider<TaskApi> taskApiProvider,
                                 ObjectProvider<AssignmentApi> assignmentApiProvider,
                                 EntityManager entityManager) {
        this.sessionRepository = sessionRepository;
        this.core = core;
        this.availabilityApiProvider = availabilityApiProvider;
        this.taskApiProvider = taskApiProvider;
        this.assignmentApiProvider = assignmentApiProvider;
        this.entityManager = entityManager;
    }

    /** A task the caller may schedule, with the assignment that makes it theirs (null for a personal task). */
    private record Target(SchedulableTask task, String title, AssignmentApi.EligibleAssignment assignment) {
    }

    // ---------------------------------------------------------------------------------------------------------
    // Place an existing task
    // ---------------------------------------------------------------------------------------------------------

    @Transactional
    public ManualSessionResponse place(Long userId, ManualSessionRequest request) {
        Instant now = Instant.now();
        ZoneId zone = core.resolveUserZone(userId);
        requireValidRange(request.startAt(), request.endAt(), zone, now);

        Long taskId = request.taskId();
        TaskSummary summary = summaryOf(taskId);
        Long assignmentId = null;
        if (summary.groupId() != null) {
            AssignmentApi.EligibleAssignment discovered = eligibleAssignments(userId).get(taskId);
            if (discovered == null) {
                throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
            }
            assignmentId = discovered.assignmentId();
        }
        Target target = lockAndResolve(userId, summary, assignmentId);

        int remainingBefore = remaining(userId, target, null);
        List<SessionWarning> warnings = warningsFor(userId, target.task(), request.startAt(), request.endAt(), null,
                remainingBefore);

        ScheduleSession session = new ScheduleSession();
        session.setProposalId(null);
        session.setTaskId(taskId);
        session.setUserId(userId);
        session.setAssignmentId(target.assignment() == null ? null : target.assignment().assignmentId());
        session.setStartAt(request.startAt());
        session.setEndAt(request.endAt());
        session.setStatus(SessionStatus.CONFIRMED);
        session.setSource(SessionSource.MANUAL);
        session.setManualIntent(true);
        ScheduleSession saved = sessionRepository.saveAndFlush(session);
        return respond(saved, target, warnings, userId);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Create a personal task together with its first session
    // ---------------------------------------------------------------------------------------------------------

    @Transactional
    public ManualSessionResponse createTaskWithSession(Long userId, ManualTaskSessionRequest request) {
        Instant now = Instant.now();
        ZoneId zone = core.resolveUserZone(userId);
        requireValidRange(request.startAt(), request.endAt(), zone, now);

        TaskApi taskApi = requireTaskApi();
        core.lockOwner(userId);
        TaskCreateRequest t = request.task();
        SchedulableTask created = taskApi.createPersonalTask(userId, new NewPersonalTaskCommand(
                t.title(), t.description(), t.deadline(), t.priority(), t.category(), t.estimatedDurationMinutes()));
        Target target = new Target(created, t.title().trim(), null);

        List<SessionWarning> warnings = warningsFor(userId, created, request.startAt(), request.endAt(), null,
                created.estimatedDurationMinutes());

        ScheduleSession session = new ScheduleSession();
        session.setTaskId(created.taskId());
        session.setUserId(userId);
        session.setStartAt(request.startAt());
        session.setEndAt(request.endAt());
        session.setStatus(SessionStatus.CONFIRMED);
        session.setSource(SessionSource.MANUAL);
        session.setManualIntent(true);
        ScheduleSession saved = sessionRepository.saveAndFlush(session);
        return respond(saved, target, warnings, userId);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Move / resize a CONFIRMED session that has not started
    // ---------------------------------------------------------------------------------------------------------

    @Transactional
    public ManualSessionResponse move(Long userId, Long sessionId, SessionMoveRequest request) {
        Instant now = Instant.now();
        ZoneId zone = core.resolveUserZone(userId);
        requireValidRange(request.startAt(), request.endAt(), zone, now);

        // Scalar discovery: no session entity is managed before the locking read below.
        ScheduleSessionRepository.SessionScope scope = sessionRepository.findScopeByIdAndUserId(sessionId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        TaskSummary summary = summaryOf(scope.getTaskId());
        if (summary.groupId() != null && scope.getAssignmentId() == null) {
            // A group-task session whose assignment cannot be established (created before V18): never moved on a guess.
            throw new AppException(ErrorCode.DATA_CONFLICT, "The assignment of this session cannot be established");
        }
        Target target = lockAndResolve(userId, summary, scope.getAssignmentId());

        ScheduleSession session = sessionRepository.findByIdAndUserIdForUpdate(sessionId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        if (session.getStatus() != SessionStatus.CONFIRMED
                || !Objects.equals(session.getAssignmentId(), scope.getAssignmentId())) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "Only a CONFIRMED session can be moved");
        }
        if (!Objects.equals(session.getVersion(), request.version())) {
            throw new AppException(ErrorCode.STALE_VERSION);
        }
        if (!session.getStartAt().isAfter(now)) {
            throw new AppException(ErrorCode.DATA_CONFLICT, "A session that has started cannot be moved");
        }

        int remainingBefore = remaining(userId, target, session.getId());
        List<SessionWarning> warnings = warningsFor(userId, target.task(), request.startAt(), request.endAt(),
                session.getId(), remainingBefore);

        session.setStartAt(request.startAt());
        session.setEndAt(request.endAt());
        session.setManualIntent(true);
        session.setVersion(session.getVersion() + 1);
        ScheduleSession saved = sessionRepository.saveAndFlush(session);
        // The owner chose this time: conflicts recorded for the old time no longer describe the session.
        core.resolveConflictsOf(List.of(saved.getId()), now);
        return respond(saved, target, warnings, userId);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Shared parts
    // ---------------------------------------------------------------------------------------------------------

    /** Ordered, not in the past, within one local day of the caller's timezone: 400 INVALID_TIME_RANGE otherwise. */
    private static void requireValidRange(Instant start, Instant end, ZoneId zone, Instant now) {
        if (!start.isBefore(end) || start.isBefore(now) || !SlotCalculator.isWithinOneLocalDay(start, end, zone)) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
    }

    private TaskApi requireTaskApi() {
        TaskApi taskApi = taskApiProvider.getIfAvailable();
        if (taskApi == null) {
            throw new AppException(ErrorCode.INTERNAL_ERROR);
        }
        return taskApi;
    }

    private Map<Long, AssignmentApi.EligibleAssignment> eligibleAssignments(Long userId) {
        AssignmentApi assignmentApi = assignmentApiProvider.getIfAvailable();
        return assignmentApi == null ? Map.of() : assignmentApi.eligibleAssignmentsByTask(userId);
    }

    private TaskSummary summaryOf(Long taskId) {
        return requireTaskApi().summaries(List.of(taskId)).stream().findFirst()
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
    }

    /**
     * Takes the group and assignment locks of a group task (ranks 1-2), then the owner lock (rank 3), then reads the
     * task again under them. A task that is not the caller's (or whose assignment is gone) is 404; the caller's own
     * task that is COMPLETED or CANCELLED, or whose assignment lost eligibility, is 409.
     */
    private Target lockAndResolve(Long userId, TaskSummary summary, Long assignmentId) {
        TaskApi taskApi = requireTaskApi();
        Map<Long, AssignmentApi.EligibleAssignment> eligible = new java.util.HashMap<>();
        if (summary.groupId() != null) {
            AssignmentApi assignmentApi = assignmentApiProvider.getIfAvailable();
            if (assignmentApi == null || assignmentId == null) {
                throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
            }
            Map<Long, AssignmentApi.ConfirmLock> locks = assignmentApi.lockForConfirm(
                    userId, Set.of(summary.groupId()), Set.of(assignmentId));
            AssignmentApi.ConfirmLock lock = locks.get(assignmentId);
            if (lock == null || !lock.eligible() || !Objects.equals(lock.taskId(), summary.taskId())) {
                throw new AppException(ErrorCode.DATA_CONFLICT, "This task is no longer assigned to you");
            }
            eligible.put(summary.taskId(),
                    new AssignmentApi.EligibleAssignment(lock.assignmentId(), lock.taskId(), lock.budgetMinutes()));
        }
        core.lockOwner(userId);
        // Everything read before the locks may predate them: read again.
        entityManager.clear();

        SchedulableTask task = taskApi.schedulableTasks(userId, eligible.keySet()).stream()
                .filter(t -> Objects.equals(t.taskId(), summary.taskId()))
                .findFirst().orElse(null);
        if (task == null) {
            boolean ownPersonal = summary.groupId() == null
                    && taskApi.personalTaskSummaries(userId).stream()
                    .anyMatch(t -> Objects.equals(t.taskId(), summary.taskId()));
            if (summary.groupId() != null || ownPersonal) {
                throw new AppException(ErrorCode.DATA_CONFLICT, "Only a TODO or IN_PROGRESS task can be scheduled");
            }
            throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
        }
        return new Target(task, summary.title(), eligible.get(summary.taskId()));
    }

    /** Minutes automatic scheduling may still place for the task, never below zero; the estimate is never touched. */
    private int remaining(Long userId, Target target, Long excludeSessionId) {
        Map<Long, AssignmentApi.EligibleAssignment> eligible = target.assignment() == null
                ? Map.of() : Map.of(target.task().taskId(), target.assignment());
        return core.computeRemainingMinutes(userId, List.of(target.task()), eligible,
                        excludeSessionId == null ? Set.of() : Set.of(excludeSessionId))
                .getOrDefault(target.task().taskId(), 0);
    }

    private List<SessionWarning> warningsFor(Long userId, SchedulableTask task, Instant start, Instant end,
                                             Long excludeSessionId, int remainingBefore) {
        TimeRange range = new TimeRange(start, end);
        List<SessionWarning> warnings = new ArrayList<>();

        AvailabilityApi availabilityApi = availabilityApiProvider.getIfAvailable();
        List<TimeRange> available = availabilityApi == null ? List.of()
                : availabilityApi.availableIntervals(userId, start, end);
        if (!SlotCalculator.isContainedWithin(range, available)) {
            warnings.add(new SessionWarning(ConflictCode.OUTSIDE_AVAILABILITY,
                    "The session is not fully inside your availability"));
        }
        // Personal fixed events and accepted shared group events (AvailabilityApi merges both).
        List<TimeRange> events = availabilityApi == null ? List.of()
                : availabilityApi.fixedEventOccurrences(userId, start, end);
        if (SlotCalculator.overlapsAny(range, events)) {
            warnings.add(new SessionWarning(ConflictCode.FIXED_EVENT_OVERLAP,
                    "The session overlaps an event on your calendar"));
        }
        List<TimeRange> others = sessionRepository
                .findByUserIdAndStatusInAndStartAtLessThanAndEndAtGreaterThan(
                        userId, List.of(SessionStatus.CONFIRMED, SessionStatus.COMPLETED), end, start).stream()
                .filter(s -> !Objects.equals(s.getId(), excludeSessionId))
                .map(ScheduleService::busyRange)
                .filter(Objects::nonNull)
                .toList();
        if (SlotCalculator.overlapsAny(range, others)) {
            warnings.add(new SessionWarning(ConflictCode.SESSION_OVERLAP,
                    "The session overlaps another scheduled session"));
        }
        if (task.deadline() != null && end.isAfter(task.deadline())) {
            warnings.add(new SessionWarning(ConflictCode.DEADLINE_EXCEEDED, "The session ends after the task deadline"));
        }
        if (SlotCalculator.minutesBetween(start, end) > remainingBefore) {
            warnings.add(new SessionWarning(ConflictCode.DURATION_EXCEEDED,
                    "The session is longer than the time left for this task"));
        }
        return warnings;
    }

    private ManualSessionResponse respond(ScheduleSession saved, Target target, List<SessionWarning> warnings,
                                          Long userId) {
        return new ManualSessionResponse(
                new SessionView(saved.getId(), saved.getTaskId(), target.title(), saved.getStartAt(),
                        saved.getEndAt(), saved.getStatus(), saved.getVersion(), saved.getSource(),
                        saved.isManualIntent(), saved.getAssignmentId()),
                List.copyOf(warnings),
                remaining(userId, target, null));
    }
}
