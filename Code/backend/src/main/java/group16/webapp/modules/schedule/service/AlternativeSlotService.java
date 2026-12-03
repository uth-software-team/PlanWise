package group16.webapp.modules.schedule.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.availability.api.AvailabilityApi;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.schedule.api.ProposalStatus;
import group16.webapp.modules.schedule.api.SessionStatus;
import group16.webapp.modules.schedule.domain.ScheduleSession;
import group16.webapp.modules.schedule.dto.AlternativesRequest;
import group16.webapp.modules.schedule.dto.AlternativesResponse;
import group16.webapp.modules.schedule.dto.AlternativesResponse.Alternative;
import group16.webapp.modules.schedule.engine.SlotCalculator;
import group16.webapp.modules.schedule.repository.ScheduleProposalRepository;
import group16.webapp.modules.schedule.repository.ScheduleSessionRepository;
import group16.webapp.modules.task.api.SchedulableTask;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskSummary;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

/**
 * E2: the nearest valid times for a task and a duration. It reuses the inputs of Generate (availability, personal
 * events, accepted group events, committed sessions) plus the owner's open draft, so a choice never collides with
 * anything the Confirm would check. Read-only and deterministic: the same inputs always give the same answer.
 */
@Service
public class AlternativeSlotService {

    private static final int DEFAULT_DAYS = 7;
    private static final int DEFAULT_LIMIT = 5;

    private final ScheduleSessionRepository sessionRepository;
    private final ScheduleProposalRepository proposalRepository;
    private final ScheduleService core;
    private final ObjectProvider<AvailabilityApi> availabilityApiProvider;
    private final ObjectProvider<TaskApi> taskApiProvider;
    private final ObjectProvider<AssignmentApi> assignmentApiProvider;

    public AlternativeSlotService(ScheduleSessionRepository sessionRepository,
                                  ScheduleProposalRepository proposalRepository,
                                  ScheduleService core,
                                  ObjectProvider<AvailabilityApi> availabilityApiProvider,
                                  ObjectProvider<TaskApi> taskApiProvider,
                                  ObjectProvider<AssignmentApi> assignmentApiProvider) {
        this.sessionRepository = sessionRepository;
        this.proposalRepository = proposalRepository;
        this.core = core;
        this.availabilityApiProvider = availabilityApiProvider;
        this.taskApiProvider = taskApiProvider;
        this.assignmentApiProvider = assignmentApiProvider;
    }

    @Transactional(readOnly = true)
    public AlternativesResponse find(Long userId, AlternativesRequest request) {
        Instant now = Instant.now();
        SchedulableTask task = requireSchedulableTask(userId, request.taskId());
        ZoneId zone = core.resolveUserZone(userId);
        int days = request.searchDays() == null ? DEFAULT_DAYS : request.searchDays();
        int limit = request.limit() == null ? DEFAULT_LIMIT : request.limit();
        Instant around = (request.around() == null ? now : request.around()).truncatedTo(ChronoUnit.MINUTES);
        Instant from = around.minus(Duration.ofDays(days)).isBefore(now) ? now : around.minus(Duration.ofDays(days));
        Instant rawUntil = around.plus(Duration.ofDays(days));
        final Instant until = from.isBefore(rawUntil) ? rawUntil : from.plus(Duration.ofDays(days));

        AvailabilityApi availability = availabilityApiProvider.getIfAvailable();
        if (availability == null || !availability.hasActiveRule(userId)) {
            return new AlternativesResponse(List.of(), from, until, "NO_AVAILABILITY_RULE");
        }
        if (task.deadline() != null && !task.deadline().isAfter(now)) {
            return new AlternativesResponse(List.of(), from, until, "DEADLINE_PASSED");
        }

        Long exclude = request.excludeSessionId();
        List<TimeRange> busy = new ArrayList<>(availability.fixedEventOccurrences(userId, from, until));
        for (ScheduleSession s : sessionRepository.findByUserIdAndStatusInAndStartAtLessThanAndEndAtGreaterThan(
                userId, List.of(SessionStatus.CONFIRMED, SessionStatus.COMPLETED), until, from)) {
            TimeRange range = ScheduleService.busyRange(s);
            if (range != null && !Objects.equals(s.getId(), exclude)) {
                busy.add(range);
            }
        }
        // The open draft is part of what the user is choosing between: its other sessions are not free time.
        proposalRepository.findByUserIdAndStatus(userId, ProposalStatus.PROPOSED).ifPresent(draft -> {
            for (ScheduleSession s : sessionRepository.findByProposalIdOrderByStartAtAsc(draft.getId())) {
                if (s.getStatus() == SessionStatus.PROPOSED && !Objects.equals(s.getId(), exclude)
                        && s.getStartAt().isBefore(until)
                        && s.getEndAt().isAfter(from)) {
                    busy.add(new TimeRange(s.getStartAt(), s.getEndAt()));
                }
            }
        });

        List<TimeRange> free = SlotCalculator.subtractBusy(availability.availableIntervals(userId, from, until), busy);
        Duration needed = Duration.ofMinutes(request.durationMinutes());
        TreeMap<Instant, Alternative> candidates = new TreeMap<>();
        for (TimeRange slot : SlotCalculator.mergeOverlapping(free)) {
            Instant start = slot.start().isBefore(now) ? now.truncatedTo(ChronoUnit.MINUTES).plus(1, ChronoUnit.MINUTES)
                    : slot.start();
            if (!start.isBefore(slot.end())) continue;
            for (TimeRange piece : SlotCalculator.splitAtLocalMidnights(new TimeRange(start, slot.end()), zone)) {
                Instant limitEnd = task.deadline() != null && task.deadline().isBefore(piece.end())
                        ? task.deadline() : piece.end();
                Instant lastStart = limitEnd.minus(needed);
                if (lastStart.isBefore(piece.start())) continue;
                // The start nearest to "around" inside the piece, plus the piece edges: every distinct best choice.
                for (Instant candidate : List.of(clamp(around, piece.start(), lastStart), piece.start(), lastStart)) {
                    candidates.computeIfAbsent(candidate, c -> new Alternative(c, c.plus(needed),
                            Math.abs(Duration.between(around, c).toMinutes())));
                }
            }
        }
        List<Alternative> chosen = candidates.values().stream()
                .sorted(Comparator.comparingLong((Alternative a) -> Math.abs(Duration.between(around, a.startAt()).toSeconds()))
                        .thenComparing(Alternative::startAt))
                .limit(limit)
                .toList();
        return new AlternativesResponse(chosen, from, until, chosen.isEmpty() ? "NO_FREE_SLOT" : null);
    }

    private static Instant clamp(Instant value, Instant low, Instant high) {
        return value.isBefore(low) ? low : value.isAfter(high) ? high : value;
    }

    /** The caller's own schedulable task (personal, or group with an eligible assignment); 404/409 as manual placement. */
    private SchedulableTask requireSchedulableTask(Long userId, Long taskId) {
        TaskApi taskApi = taskApiProvider.getIfAvailable();
        if (taskApi == null) {
            throw new AppException(ErrorCode.INTERNAL_ERROR);
        }
        TaskSummary summary = taskApi.summaries(List.of(taskId)).stream().findFirst()
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        AssignmentApi assignmentApi = assignmentApiProvider.getIfAvailable();
        Map<Long, AssignmentApi.EligibleAssignment> eligible = assignmentApi == null ? Map.of()
                : assignmentApi.eligibleAssignmentsByTask(userId);
        if (summary.groupId() != null && !eligible.containsKey(taskId)) {
            throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
        }
        Set<Long> accepted = summary.groupId() != null ? Set.of(taskId) : Set.of();
        return taskApi.schedulableTasks(userId, accepted).stream()
                .filter(t -> Objects.equals(t.taskId(), taskId)).findFirst()
                .orElseThrow(() -> new AppException(
                        summary.groupId() == null && taskApi.personalTaskSummaries(userId).stream()
                                .noneMatch(t -> Objects.equals(t.taskId(), taskId))
                                ? ErrorCode.RESOURCE_NOT_FOUND : ErrorCode.DATA_CONFLICT));
    }
}
