package group16.webapp.modules.group.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.availability.api.AvailabilityApi;
import group16.webapp.modules.availability.api.CalendarApi;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.group.api.GroupAccessApi;
import group16.webapp.modules.group.api.GroupSlotAvailabilityApi;
import group16.webapp.modules.group.dto.CommonTimesRequest;
import group16.webapp.modules.group.dto.CommonTimesRequest.DailyWindow;
import group16.webapp.modules.group.dto.CommonTimesResponse;
import group16.webapp.modules.group.dto.GroupAvailabilityResponse;
import group16.webapp.modules.group.dto.GroupAvailabilityResponse.BusyInterval;
import group16.webapp.modules.group.dto.GroupAvailabilityResponse.MemberBusy;
import group16.webapp.modules.group.service.GroupAvailabilityService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
public class GroupAvailabilityServiceImpl implements GroupAvailabilityService, GroupSlotAvailabilityApi {

    private final UserApi userApi;
    private final GroupAccessApi groupAccessApi;
    /** Optional until CAL-01 provides an implementation. */
    private final ObjectProvider<CalendarApi> calendarApiProvider;
    private final ObjectProvider<AvailabilityApi> availabilityApiProvider;

    public GroupAvailabilityServiceImpl(UserApi userApi, GroupAccessApi groupAccessApi,
                                        ObjectProvider<CalendarApi> calendarApiProvider,
                                        ObjectProvider<AvailabilityApi> availabilityApiProvider) {
        this.userApi = userApi;
        this.groupAccessApi = groupAccessApi;
        this.calendarApiProvider = calendarApiProvider;
        this.availabilityApiProvider = availabilityApiProvider;
    }

    @Override
    @Transactional(readOnly = true)
    public GroupAvailabilityResponse getAvailability(Long callerId, Long groupId, Instant start, Instant end) {
        userApi.findById(callerId)
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
        if (!start.isBefore(end) || DateUtils.exceedsMaxQueryRange(start, end)) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
        groupAccessApi.requireMember(groupId, callerId);

        CalendarApi calendarApi = calendarApiProvider.getIfAvailable();
        if (calendarApi == null) {
            throw new AppException(ErrorCode.NOT_IMPLEMENTED);
        }

        List<MemberBusy> members = groupAccessApi.memberIds(groupId).stream()
                .map(userId -> new MemberBusy(userId,
                        normalize(calendarApi.busyIntervals(userId, start, end), start, end)))
                .toList();
        return new GroupAvailabilityResponse(members);
    }

    @Override
    @Transactional(readOnly = true)
    public CommonTimesResponse findCommonTimes(Long callerId, Long groupId, CommonTimesRequest request) {
        UserSummary caller = userApi.findById(callerId)
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
        ZoneId zone = zoneOf(caller);

        LocalDate startDate = request.startDate();
        LocalDate endDate = request.endDate();
        if (endDate.isBefore(startDate)
                || ChronoUnit.DAYS.between(startDate, endDate) + 1 > CommonTimesRequest.MAX_DAYS) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
        Set<Long> selected = new LinkedHashSet<>(request.participantIds());
        Set<Long> required = request.requiredParticipantIds() == null
                ? Set.of() : new LinkedHashSet<>(request.requiredParticipantIds());
        if (!selected.containsAll(required)) {
            throw invalid("requiredParticipantIds", "Required participants must be among the selected participants");
        }
        LocalDate preferredDate = request.preferredDate();
        if (preferredDate != null && (preferredDate.isBefore(startDate) || preferredDate.isAfter(endDate))) {
            throw invalid("preferredDate", "Must be inside the search range");
        }
        if (request.preferredTime() != null && !wholeMinute(request.preferredTime())) {
            throw invalid("preferredTime", "Must be a time of day in whole minutes");
        }
        List<CommonTimeSearch.Window> windows = windows(request.dailyWindows());

        groupAccessApi.requireMember(groupId, callerId);
        if (!new HashSet<>(groupAccessApi.memberIds(groupId)).containsAll(selected)) {
            throw invalid("participantIds", "Every participant must be an active member of the group");
        }

        CalendarApi calendarApi = calendarApiProvider.getIfAvailable();
        AvailabilityApi availabilityApi = availabilityApiProvider.getIfAvailable();
        if (calendarApi == null || availabilityApi == null) {
            throw new AppException(ErrorCode.NOT_IMPLEMENTED);
        }

        // Date bounds are in the caller's zone; atStartOfDay resolves a DST gap at midnight deterministically.
        Instant windowStart = startDate.atStartOfDay(zone).toInstant();
        Instant windowEnd = endDate.plusDays(1).atStartOfDay(zone).toInstant();

        List<Long> participants = List.copyOf(selected);
        List<MemberTimes> times = loadOnce(calendarApi, availabilityApi, participants, windowStart, windowEnd);

        CommonTimeSearch.Query query = new CommonTimeSearch.Query(zone, startDate, endDate,
                Duration.ofMinutes(request.durationMinutes()), participants, List.copyOf(required), windows,
                request.preferredTime(), preferredDate, Boolean.TRUE.equals(request.includeOutsideWindows()),
                request.exactPage() == null ? 0 : request.exactPage(),
                request.alternativePage() == null ? 0 : request.alternativePage());
        return CommonTimeSearch.run(query, times, windowEnd);
    }

    @Override
    @Transactional(readOnly = true)
    public Map<Long, Boolean> availableMembers(Collection<Long> userIds, Instant start, Instant end) {
        CalendarApi calendarApi = calendarApiProvider.getIfAvailable();
        AvailabilityApi availabilityApi = availabilityApiProvider.getIfAvailable();
        if (calendarApi == null || availabilityApi == null) {
            throw new AppException(ErrorCode.NOT_IMPLEMENTED);
        }
        List<Long> ids = List.copyOf(new LinkedHashSet<>(userIds));
        List<MemberTimes> times = loadOnce(calendarApi, availabilityApi, ids, start, end);
        long s = MemberTimes.key(start);
        long e = MemberTimes.key(end);
        Map<Long, Boolean> result = new LinkedHashMap<>();
        for (int i = 0; i < ids.size(); i++) {
            result.put(ids.get(i), times.get(i).isAvailable(s, e));
        }
        return result;
    }

    /** One load of rule presence, busy ranges and declared ranges per member for the whole search. */
    private static List<MemberTimes> loadOnce(CalendarApi calendarApi, AvailabilityApi availabilityApi,
                                              List<Long> userIds, Instant start, Instant end) {
        List<MemberTimes> times = new ArrayList<>(userIds.size());
        for (Long userId : userIds) {
            boolean hasRule = availabilityApi.hasActiveRule(userId);
            List<TimeRange> busy = MemberTimes.merge(calendarApi.busyIntervals(userId, start, end), start, end);
            List<TimeRange> declared = hasRule
                    ? MemberTimes.merge(availabilityApi.availableIntervals(userId, start, end), start, end)
                    : List.of();
            times.add(new MemberTimes(hasRule, busy, declared));
        }
        return times;
    }

    private static ZoneId zoneOf(UserSummary user) {
        return DateUtils.isValidTimezone(user.timezone())
                ? ZoneId.of(user.timezone()) : ZoneId.of(DateUtils.DEFAULT_TIMEZONE);
    }

    private static boolean wholeMinute(LocalTime time) {
        return time.getSecond() == 0 && time.getNano() == 0;
    }

    /** Validated, merged (overlapping or adjacent) daily windows sorted by start. */
    private static List<CommonTimeSearch.Window> windows(List<DailyWindow> requested) {
        if (requested == null || requested.isEmpty()) {
            return List.of();
        }
        List<DailyWindow> sorted = new ArrayList<>(requested);
        for (DailyWindow w : sorted) {
            if (!wholeMinute(w.start()) || !wholeMinute(w.end()) || !w.start().isBefore(w.end())) {
                throw invalid("dailyWindows", "Each window needs whole minutes and start before end");
            }
        }
        sorted.sort(Comparator.comparing(DailyWindow::start));
        List<CommonTimeSearch.Window> merged = new ArrayList<>();
        for (DailyWindow w : sorted) {
            int last = merged.size() - 1;
            if (last >= 0 && !w.start().isAfter(merged.get(last).end())) {
                LocalTime end = w.end().isAfter(merged.get(last).end()) ? w.end() : merged.get(last).end();
                merged.set(last, new CommonTimeSearch.Window(merged.get(last).start(), end));
            } else {
                merged.add(new CommonTimeSearch.Window(w.start(), w.end()));
            }
        }
        return List.copyOf(merged);
    }

    private static AppException invalid(String field, String message) {
        return new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(),
                Map.of(field, message));
    }

    /** Clips to {@code [start, end)}, drops empty ranges, sorts by start and merges overlapping or adjacent ones. */
    private static List<BusyInterval> normalize(List<TimeRange> ranges, Instant start, Instant end) {
        return MemberTimes.merge(ranges, start, end).stream()
                .map(r -> new BusyInterval(r.start(), r.end()))
                .toList();
    }
}
