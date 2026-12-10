package group16.webapp.modules.schedule.service;

import group16.webapp.common.dto.ConflictErrorDto;
import group16.webapp.common.exception.ConflictCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.auth.api.TimezoneChangeListener;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.availability.api.AvailabilityApi;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.schedule.api.ConflictCause;
import group16.webapp.modules.schedule.api.SessionStatus;
import group16.webapp.modules.schedule.domain.ScheduleProposal;
import group16.webapp.modules.schedule.domain.ScheduleSession;
import group16.webapp.modules.schedule.engine.ConstraintValidator;
import group16.webapp.modules.schedule.engine.SlotCalculator;
import group16.webapp.modules.schedule.repository.ScheduleProposalRepository;
import group16.webapp.modules.schedule.repository.ScheduleSessionRepository;
import group16.webapp.modules.task.api.SchedulableTask;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskScheduleImpactListener;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.api.TaskSummary;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Schedule impact of a change of an owner's scheduling inputs (WP-5): after a Task deadline or estimate, Fixed Event,
 * availability or timezone write, every CONFIRMED session of the owner that has not ended is validated again with
 * the existing {@link ConstraintValidator} and the result is reconciled into {@code schedule_conflicts}.
 *
 * <p>Rules: a session is validated on its own, so it is never compared with itself and its planned minutes are not
 * subtracted twice; HC-05 (past) does not apply to a session that already started (the validation time is its own
 * start); COMPLETED sessions, early completions included, and ended sessions are not validated and keep their times;
 * overlap with other sessions (HC-01) is not re-evaluated because none of these writers changes it, and task
 * eligibility (HC-08) is handled by the assignment lifecycle, not here. HC-07 is evaluated per task over the
 * committed sessions in start order: the limit is the assignment's {@code budget_minutes} when it has one (the
 * budget is never rewritten by a task edit, so a reduced estimate does not create a conflict for such a task),
 * otherwise the task estimate (personal tasks and legacy assignments); the sessions that push the running total over
 * the limit are DURATION_EXCEEDED. No session is moved. The caller holds the owner lock.
 */
@Service
public class ScheduleImpactService implements TaskScheduleImpactListener, TimezoneChangeListener {

    private static final List<SessionStatus> COMMITTED = List.of(SessionStatus.CONFIRMED, SessionStatus.COMPLETED);
    private static final Set<ConflictCode> TRACKED = EnumSet.of(ConflictCode.DEADLINE_EXCEEDED,
            ConflictCode.FIXED_EVENT_OVERLAP, ConflictCode.OUTSIDE_AVAILABILITY, ConflictCode.INVALID_TIME_RANGE);

    /** Cancel reason of the sessions and the draft of a deleted personal task (QA BUG-09). */
    static final String CANCEL_TASK_DELETED = "TASK_DELETED";
    /** Cancel reasons of a personal task moved to COMPLETED or CANCELLED (audit TGE-01). */
    static final String CANCEL_TASK_COMPLETED = "TASK_COMPLETED";
    static final String CANCEL_TASK_CANCELLED = "TASK_CANCELLED";
    /** Cancel reason of the sessions and the draft of a personal task that became a parent (task hierarchy Q5). */
    static final String CANCEL_TASK_BECAME_PARENT = "TASK_BECAME_PARENT";

    private final ScheduleSessionRepository sessionRepository;
    private final ScheduleProposalRepository proposalRepository;
    private final ScheduleOwnerLockService ownerLockService;
    private final ScheduleConflictService conflictService;
    private final ConstraintValidator constraintValidator;
    private final ObjectProvider<AvailabilityApi> availabilityApiProvider;
    private final ObjectProvider<TaskApi> taskApiProvider;
    private final ObjectProvider<AssignmentApi> assignmentApiProvider;
    private final ObjectProvider<UserApi> userApiProvider;
    private final Clock clock;

    public ScheduleImpactService(ScheduleSessionRepository sessionRepository,
                                 ScheduleProposalRepository proposalRepository,
                                 ScheduleOwnerLockService ownerLockService,
                                 ScheduleConflictService conflictService,
                                 ConstraintValidator constraintValidator,
                                 ObjectProvider<AvailabilityApi> availabilityApiProvider,
                                 ObjectProvider<TaskApi> taskApiProvider,
                                 ObjectProvider<AssignmentApi> assignmentApiProvider,
                                 ObjectProvider<UserApi> userApiProvider) {
        this.sessionRepository = sessionRepository;
        this.proposalRepository = proposalRepository;
        this.ownerLockService = ownerLockService;
        this.conflictService = conflictService;
        this.constraintValidator = constraintValidator;
        this.availabilityApiProvider = availabilityApiProvider;
        this.taskApiProvider = taskApiProvider;
        this.assignmentApiProvider = assignmentApiProvider;
        this.userApiProvider = userApiProvider;
        this.clock = Clock.systemUTC();
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void lockOwner(Long ownerUserId) {
        ownerLockService.lock(List.of(ownerUserId));
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void taskInputsChanged(Long ownerUserId, Long taskId) {
        revalidate(ownerUserId, ConflictCause.TASK_UPDATE);
    }

    /**
     * QA BUG-09: a personal task was soft-deleted; the caller holds the owner lock and has written the task row.
     * CONFIRMED sessions of the task with {@code endAt > now} (in progress included) are cancelled with their
     * original times; ended CONFIRMED and COMPLETED sessions are kept. The owner's open draft is cancelled as a whole
     * when it holds a PROPOSED session of the task (WP-3 policy). Conflicts of the cancelled sessions are resolved.
     * Personal sessions never carry an assignment (D15), hence the {@code assignment_id IS NULL} query.
     */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void taskDeleted(Long ownerUserId, Long taskId) {
        releaseTaskTime(ownerUserId, taskId, CANCEL_TASK_DELETED);
    }

    /**
     * Audit TGE-01: a personal task moved to COMPLETED or CANCELLED. Same policy as {@link #taskDeleted}, with the
     * reason TASK_COMPLETED or TASK_CANCELLED (the codes the group-task lifecycle uses).
     */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void taskEnded(Long ownerUserId, Long taskId, TaskStatus endStatus) {
        String reason = switch (endStatus) {
            case COMPLETED -> CANCEL_TASK_COMPLETED;
            case CANCELLED -> CANCEL_TASK_CANCELLED;
            default -> throw new IllegalArgumentException("Not an end status: " + endStatus);
        };
        releaseTaskTime(ownerUserId, taskId, reason);
    }

    /**
     * Task hierarchy Q5 (PR-T03): a personal task got its first live child. Same policy as {@link #taskDeleted}, with
     * the reason TASK_BECAME_PARENT: its CONFIRMED sessions that have not ended and a draft holding one of its PROPOSED
     * sessions are cancelled; ended and COMPLETED sessions are kept.
     */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void taskBecameParent(Long ownerUserId, Long taskId) {
        releaseTaskTime(ownerUserId, taskId, CANCEL_TASK_BECAME_PARENT);
    }

    private void releaseTaskTime(Long ownerUserId, Long taskId, String reason) {
        Instant now = Instant.now(clock);
        Optional<ScheduleProposal> draft = proposalRepository.findActiveForUpdate(ownerUserId);
        List<Long> cancelledIds = new ArrayList<>();
        for (ScheduleSession s : sessionRepository.findByUserIdAndTaskIdAndAssignmentIdIsNullAndStatusAndEndAtGreaterThan(
                ownerUserId, taskId, SessionStatus.CONFIRMED, now)) {
            s.cancel(reason, now);
            sessionRepository.save(s);
            cancelledIds.add(s.getId());
        }
        if (draft.isPresent()) {
            List<ScheduleSession> proposed = sessionRepository.findByProposalIdOrderByStartAtAsc(draft.get().getId());
            boolean affected = proposed.stream().anyMatch(s -> s.getStatus() == SessionStatus.PROPOSED
                    && Objects.equals(s.getTaskId(), taskId));
            if (affected) {
                for (ScheduleSession s : proposed) {
                    if (s.getStatus() == SessionStatus.PROPOSED) {
                        s.cancel(reason, now);
                        sessionRepository.save(s);
                    }
                }
                draft.get().cancel(reason);
                proposalRepository.save(draft.get());
            }
        }
        sessionRepository.flush();
        conflictService.resolveForSessions(cancelledIds, now);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void timezoneChanged(Long userId) {
        revalidate(userId, ConflictCause.TIMEZONE);
    }

    /** SCH-PW: the available time is availability ∩ planning window; a new window is an availability change. */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void planningWindowChanged(Long userId) {
        revalidate(userId, ConflictCause.AVAILABILITY);
    }

    /** Validates the owner's CONFIRMED sessions that have not ended and reconciles their conflicts. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void revalidate(Long ownerUserId, ConflictCause cause) {
        Instant now = Instant.now(clock);
        List<ScheduleSession> sessions = sessionRepository
                .findByUserIdAndStatusAndEndAtGreaterThanOrderByStartAtAscIdAsc(
                        ownerUserId, SessionStatus.CONFIRMED, now);
        List<ScheduleConflictService.Violation> found = new ArrayList<>();
        if (!sessions.isEmpty()) {
            found.addAll(sourceViolations(ownerUserId, sessions));
            found.addAll(durationViolations(ownerUserId, sessions, now));
        }
        // Sessions that ended, were cancelled or completed are not in the list: their ACTIVE rows are resolved.
        conflictService.reconcile(ownerUserId, cause, found, now);
    }

    /** HC-02, HC-03, HC-04 and HC-06 through the existing validator, one session at a time. */
    private List<ScheduleConflictService.Violation> sourceViolations(Long ownerUserId, List<ScheduleSession> sessions) {
        Instant minStart = sessions.stream().map(ScheduleSession::getStartAt).min(Instant::compareTo).orElseThrow();
        Instant maxEnd = sessions.stream().map(ScheduleSession::getEndAt).max(Instant::compareTo).orElseThrow();
        AvailabilityApi availabilityApi = availabilityApiProvider.getIfAvailable();
        List<TimeRange> available = availabilityApi != null
                ? availabilityApi.availableIntervals(ownerUserId, minStart, maxEnd) : List.of();
        List<TimeRange> fixedEvents = availabilityApi != null
                ? availabilityApi.fixedEventOccurrences(ownerUserId, minStart, maxEnd) : List.of();

        TaskApi taskApi = taskApiProvider.getIfAvailable();
        List<Long> taskIds = sessions.stream().map(ScheduleSession::getTaskId).distinct().toList();
        Map<Long, TaskSummary> summaries = taskApi == null ? Map.of()
                : taskApi.summaries(taskIds).stream().collect(Collectors.toMap(TaskSummary::taskId, Function.identity()));
        ZoneId zone = zoneOf(ownerUserId);

        List<ScheduleConflictService.Violation> result = new ArrayList<>();
        for (ScheduleSession s : sessions) {
            if (!summaries.containsKey(s.getTaskId())) {
                continue; // a deleted task is the lifecycle's business, not a schedule conflict
            }
            // Single-session batch: no sibling and no busy set, so the session is never compared with itself.
            // The validation time is the session's own start, so HC-05 cannot fire for a session in progress.
            List<ConflictErrorDto> conflicts = constraintValidator.validateBatch(
                    List.of(s), available, fixedEvents, List.of(), summaries, Map.of(), Set.of(s.getTaskId()),
                    zone, s.getStartAt());
            Set<ConflictCode> reasons = new HashSet<>();
            for (ConflictErrorDto c : conflicts) {
                if (TRACKED.contains(c.code())) {
                    reasons.add(c.code());
                }
            }
            for (ConflictCode reason : reasons) {
                result.add(new ScheduleConflictService.Violation(
                        s.getId(), s.getAssignmentId(), s.getTaskId(), reason.name()));
            }
        }
        return result;
    }

    /** HC-07 over the committed sessions of each task, see the class comment. */
    private List<ScheduleConflictService.Violation> durationViolations(Long ownerUserId, List<ScheduleSession> sessions,
                                                                      Instant now) {
        TaskApi taskApi = taskApiProvider.getIfAvailable();
        if (taskApi == null) {
            return List.of();
        }
        AssignmentApi assignmentApi = assignmentApiProvider.getIfAvailable();
        Map<Long, AssignmentApi.EligibleAssignment> eligible = assignmentApi == null ? Map.of()
                : assignmentApi.eligibleAssignmentsByTask(ownerUserId);
        Set<Long> taskIds = sessions.stream().map(ScheduleSession::getTaskId).collect(Collectors.toSet());
        Map<Long, Integer> estimates = new HashMap<>();
        for (SchedulableTask t : taskApi.schedulableTasks(ownerUserId, eligible.keySet())) {
            estimates.put(t.taskId(), t.estimatedDurationMinutes());
        }
        Map<Long, List<ScheduleSession>> committedByTask = sessionRepository
                .findByUserIdAndTaskIdInAndStatusIn(ownerUserId, taskIds, COMMITTED).stream()
                .collect(Collectors.groupingBy(ScheduleSession::getTaskId));

        List<ScheduleConflictService.Violation> result = new ArrayList<>();
        for (Long taskId : taskIds) {
            AssignmentApi.EligibleAssignment assignment = eligible.get(taskId);
            Integer limit;
            List<ScheduleSession> pool = new ArrayList<>(committedByTask.getOrDefault(taskId, List.of()));
            if (assignment != null && assignment.budgetMinutes() != null) {
                limit = assignment.budgetMinutes();
                pool.removeIf(s -> !java.util.Objects.equals(s.getAssignmentId(), assignment.assignmentId()));
            } else {
                limit = estimates.get(taskId);
            }
            if (limit == null) {
                continue;
            }
            pool.sort(Comparator.comparing(ScheduleSession::getStartAt).thenComparing(ScheduleSession::getId));
            int total = 0;
            for (ScheduleSession s : pool) {
                total += SlotCalculator.minutesBetween(s.getStartAt(), s.getEndAt());
                if (s.getStatus() == SessionStatus.CONFIRMED && s.getEndAt().isAfter(now) && total > limit) {
                    result.add(new ScheduleConflictService.Violation(
                            s.getId(), s.getAssignmentId(), s.getTaskId(), ConflictCode.DURATION_EXCEEDED.name()));
                }
            }
        }
        return result;
    }

    private ZoneId zoneOf(Long userId) {
        UserApi userApi = userApiProvider.getIfAvailable();
        if (userApi == null) {
            return ZoneId.of(DateUtils.DEFAULT_TIMEZONE);
        }
        return userApi.findById(userId)
                .map(UserSummary::timezone)
                .filter(DateUtils::isValidTimezone)
                .map(ZoneId::of)
                .orElse(ZoneId.of(DateUtils.DEFAULT_TIMEZONE));
    }
}
