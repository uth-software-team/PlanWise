package group16.webapp.modules.availability.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.availability.api.AvailabilityApi;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.groupevent.api.GroupEventApi;
import group16.webapp.modules.schedule.api.ConflictCause;
import group16.webapp.modules.availability.dto.AvailabilityRuleRequest;
import group16.webapp.modules.availability.dto.AvailabilityRuleResponse;
import group16.webapp.modules.availability.entity.AvailabilityRuleEntity;
import group16.webapp.modules.availability.repository.AvailabilityRuleRepository;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.*;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

@Service
public class AvailabilityService implements AvailabilityApi {

    private final AvailabilityRuleRepository ruleRepository;
    private final FixedEventService fixedEventService;
    private final ObjectProvider<UserApi> userApiProvider;
    /** Optional: accepted shared group events reserve time like fixed events. */
    private final ObjectProvider<GroupEventApi> groupEventApiProvider;

    public AvailabilityService(
            AvailabilityRuleRepository ruleRepository,
            FixedEventService fixedEventService,
            ObjectProvider<UserApi> userApiProvider
    ) {
        this(ruleRepository, fixedEventService, userApiProvider, null);
    }

    @Autowired
    public AvailabilityService(
            AvailabilityRuleRepository ruleRepository,
            FixedEventService fixedEventService,
            ObjectProvider<UserApi> userApiProvider,
            ObjectProvider<GroupEventApi> groupEventApiProvider
    ) {
        this.ruleRepository = ruleRepository;
        this.fixedEventService = fixedEventService;
        this.userApiProvider = userApiProvider;
        this.groupEventApiProvider = groupEventApiProvider;
    }

    @Transactional(readOnly = true)
    public List<AvailabilityRuleResponse> listRules(Long userId) {
        return ruleRepository.findByUserIdOrderByDayOfWeekAscStartTimeAsc(userId).stream()
                .map(this::toResponse)
                .toList();
    }

    @Transactional
    public AvailabilityRuleResponse createRule(Long userId, AvailabilityRuleRequest request) {
        validateTimeRange(request.startTime(), request.endTime());
        fixedEventService.lockOwnerForSourceWrite(userId);

        AvailabilityRuleEntity entity = new AvailabilityRuleEntity();
        entity.setUserId(userId);
        entity.setDayOfWeek(request.dayOfWeek().shortValue());
        entity.setStartTime(request.startTime());
        entity.setEndTime(request.endTime());
        entity.setActive(request.active() != null ? request.active() : true);

        AvailabilityRuleEntity saved = ruleRepository.saveAndFlush(entity);
        fixedEventService.sourcesChanged(userId, ConflictCause.AVAILABILITY);
        return toResponse(saved);
    }

    @Transactional
    public AvailabilityRuleResponse updateRule(Long userId, Long ruleId, AvailabilityRuleRequest request) {
        validateTimeRange(request.startTime(), request.endTime());
        fixedEventService.lockOwnerForSourceWrite(userId);

        AvailabilityRuleEntity entity = ruleRepository.findByIdAndUserId(ruleId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));

        entity.setDayOfWeek(request.dayOfWeek().shortValue());
        entity.setStartTime(request.startTime());
        entity.setEndTime(request.endTime());
        // Omitted active keeps the current value; it must not silently re-enable a deactivated rule (TV1, D-1).
        if (request.active() != null) {
            entity.setActive(request.active());
        }

        AvailabilityRuleEntity saved = ruleRepository.saveAndFlush(entity);
        fixedEventService.sourcesChanged(userId, ConflictCause.AVAILABILITY);
        return toResponse(saved);
    }

    @Transactional
    public void deleteRule(Long userId, Long ruleId) {
        fixedEventService.lockOwnerForSourceWrite(userId);
        AvailabilityRuleEntity entity = ruleRepository.findByIdAndUserId(ruleId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        ruleRepository.delete(entity);
        ruleRepository.flush();
        fixedEventService.sourcesChanged(userId, ConflictCause.AVAILABILITY);
    }

    @Override
    @Transactional(readOnly = true)
    public boolean hasActiveRule(Long userId) {
        return ruleRepository.existsByUserIdAndActiveTrue(userId);
    }

    /**
     * Available time in {@code [start, end)}: each active rule on each local date of the user's timezone, cut to the
     * user's daily planning window (SCH-PW: the scheduler only places work in availability ∩ planning window). Every
     * caller (Generate, Confirm/edit checks, alternatives, manual placement, conflict re-checks, AI free time, group
     * common times) therefore sees the same time. A user view without a window (test doubles) is not limited.
     */
    @Override
    @Transactional(readOnly = true)
    public List<TimeRange> availableIntervals(Long userId, Instant start, Instant end) {
        if (start == null || end == null || !start.isBefore(end)) {
            return List.of();
        }

        List<AvailabilityRuleEntity> activeRules = ruleRepository.findByUserIdAndActiveTrue(userId);
        if (activeRules.isEmpty()) {
            return List.of();
        }

        Optional<UserSummary> user = findUser(userId);
        ZoneId userZone = zoneOf(user);
        LocalTime windowStart = user.map(UserSummary::planningStart).orElse(null);
        LocalTime windowEnd = user.map(UserSummary::planningEnd).orElse(null);
        boolean limited = windowStart != null && windowEnd != null && windowStart.isBefore(windowEnd);
        Map<Integer, List<AvailabilityRuleEntity>> rulesByDay = activeRules.stream()
                .collect(Collectors.groupingBy(r -> r.getDayOfWeek().intValue()));

        LocalDate firstDate = LocalDate.ofInstant(start, userZone);
        LocalDate lastDate = LocalDate.ofInstant(end.minusNanos(1), userZone);

        List<TimeRange> rawRanges = new ArrayList<>();
        for (LocalDate date = firstDate; !date.isAfter(lastDate); date = date.plusDays(1)) {
            List<AvailabilityRuleEntity> dayRules = rulesByDay.get(date.getDayOfWeek().getValue());
            if (dayRules == null) {
                continue;
            }
            for (AvailabilityRuleEntity rule : dayRules) {
                LocalTime from = rule.getStartTime();
                LocalTime to = rule.getEndTime();
                if (limited) {
                    // Same local date on both sides, so the cut is a plain wall-clock intersection.
                    from = from.isBefore(windowStart) ? windowStart : from;
                    to = to.isAfter(windowEnd) ? windowEnd : to;
                    if (!from.isBefore(to)) {
                        continue;
                    }
                }
                Instant ruleStart = ZonedDateTime.of(date, from, userZone).toInstant();
                Instant ruleEnd = ZonedDateTime.of(date, to, userZone).toInstant();

                Instant clippedStart = ruleStart.isAfter(start) ? ruleStart : start;
                Instant clippedEnd = ruleEnd.isBefore(end) ? ruleEnd : end;

                if (clippedStart.isBefore(clippedEnd)) {
                    rawRanges.add(new TimeRange(clippedStart, clippedEnd));
                }
            }
        }

        return mergeRanges(rawRanges);
    }

    @Override
    @Transactional(readOnly = true)
    public List<TimeRange> fixedEventOccurrences(Long userId, Instant start, Instant end) {
        List<TimeRange> fixed = fixedEventService.expandMergedOccurrences(userId, start, end);
        GroupEventApi groupEvents = groupEventApiProvider == null ? null : groupEventApiProvider.getIfAvailable();
        if (groupEvents == null) {
            return fixed;
        }
        // Accepted shared group events block scheduling exactly like fixed events (Generate, Confirm, revalidate).
        List<TimeRange> combined = new ArrayList<>(fixed);
        combined.addAll(groupEvents.reservedIntervals(userId, start, end));
        return mergeRanges(combined);
    }

    private void validateTimeRange(LocalTime startTime, LocalTime endTime) {
        if (startTime == null || endTime == null || !startTime.isBefore(endTime)) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
    }

    private Optional<UserSummary> findUser(Long userId) {
        UserApi userApi = userApiProvider.getIfAvailable();
        return userApi == null ? Optional.empty() : userApi.findById(userId);
    }

    private static ZoneId zoneOf(Optional<UserSummary> user) {
        return user
                .map(UserSummary::timezone)
                .filter(DateUtils::isValidTimezone)
                .map(ZoneId::of)
                .orElse(ZoneId.of(DateUtils.DEFAULT_TIMEZONE));
    }

    static List<TimeRange> mergeRanges(List<TimeRange> ranges) {
        if (ranges.size() <= 1) {
            return List.copyOf(ranges);
        }
        List<TimeRange> sorted = new ArrayList<>(ranges);
        sorted.sort(Comparator.comparing(TimeRange::start).thenComparing(TimeRange::end));

        List<TimeRange> merged = new ArrayList<>();
        TimeRange current = sorted.get(0);
        for (int i = 1; i < sorted.size(); i++) {
            TimeRange next = sorted.get(i);
            if (!next.start().isAfter(current.end())) {
                Instant newEnd = next.end().isAfter(current.end()) ? next.end() : current.end();
                current = new TimeRange(current.start(), newEnd);
            } else {
                merged.add(current);
                current = next;
            }
        }
        merged.add(current);
        return merged;
    }

    private AvailabilityRuleResponse toResponse(AvailabilityRuleEntity entity) {
        return new AvailabilityRuleResponse(
                entity.getId(),
                entity.getDayOfWeek().intValue(),
                entity.getStartTime(),
                entity.getEndTime(),
                entity.isActive(),
                entity.getCreatedAt()
        );
    }
}