package group16.webapp.modules.availability.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.availability.api.CalendarApi;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.availability.dto.CalendarResponse;
import group16.webapp.modules.availability.dto.CalendarResponse.CalendarFixedEvent;
import group16.webapp.modules.availability.dto.CalendarResponse.CalendarSession;
import group16.webapp.modules.groupevent.api.GroupEventApi;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.schedule.api.ScheduledSession;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskSummary;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.ZoneId;
import java.util.*;
import java.util.stream.Collectors;

@Service
public class CalendarService implements CalendarApi {

    private final FixedEventService fixedEventService;
    private final ObjectProvider<ScheduleApi> scheduleApiProvider;
    private final ObjectProvider<TaskApi> taskApiProvider;
    private final ObjectProvider<GroupEventApi> groupEventApiProvider;

    public CalendarService(
            FixedEventService fixedEventService,
            ObjectProvider<ScheduleApi> scheduleApiProvider,
            ObjectProvider<TaskApi> taskApiProvider
    ) {
        this(fixedEventService, scheduleApiProvider, taskApiProvider, null);
    }

    @Autowired
    public CalendarService(
            FixedEventService fixedEventService,
            ObjectProvider<ScheduleApi> scheduleApiProvider,
            ObjectProvider<TaskApi> taskApiProvider,
            ObjectProvider<GroupEventApi> groupEventApiProvider
    ) {
        this.fixedEventService = fixedEventService;
        this.scheduleApiProvider = scheduleApiProvider;
        this.taskApiProvider = taskApiProvider;
        this.groupEventApiProvider = groupEventApiProvider;
    }

    private GroupEventApi groupEvents() {
        return groupEventApiProvider == null ? null : groupEventApiProvider.getIfAvailable();
    }

    @Transactional(readOnly = true)
    public CalendarResponse getCalendar(Long userId, Instant start, Instant end) {
        // D14: start < end and end - start <= 366 days.
        if (start == null || end == null || !start.isBefore(end) || DateUtils.exceedsMaxQueryRange(start, end)) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }

        ZoneId userZone = fixedEventService.resolveUserZone(userId);
        List<CalendarFixedEvent> fixedEvents = fixedEventService.expandCalendarOccurrences(userId, start, end, userZone);

        List<ScheduledSession> committedSessions = fetchCommittedSessions(userId, start, end);
        Map<Long, String> titleByTaskId = fetchTaskTitles(committedSessions);

        List<CalendarSession> sessions = committedSessions.stream()
                .sorted(Comparator.comparing(ScheduledSession::startAt)
                        .thenComparing(ScheduledSession::endAt)
                        .thenComparing(ScheduledSession::sessionId))
                .map(s -> new CalendarSession(
                        s.sessionId(),
                        s.taskId(),
                        titleByTaskId.getOrDefault(s.taskId(), "Task #" + s.taskId()),
                        s.startAt(),
                        s.endAt(),
                        s.status().name(),
                        s.version()
                ))
                .toList();

        ScheduleApi scheduleApi = scheduleApiProvider.getIfAvailable();
        List<CalendarResponse.CalendarConflict> conflicts = scheduleApi == null || sessions.isEmpty()
                ? List.of()
                : scheduleApi.activeConflicts(userId, sessions.stream().map(CalendarSession::sessionId).toList())
                .stream()
                .map(c -> new CalendarResponse.CalendarConflict(c.conflictId(), c.sessionId(), c.taskId(),
                        c.reasonCode(), c.cause(), c.detectedAt()))
                .toList();

        GroupEventApi groupEventApi = groupEvents();
        List<CalendarResponse.CalendarGroupEvent> groupEvents = groupEventApi == null ? List.of()
                : groupEventApi.reservedEvents(userId, start, end).stream()
                .map(e -> new CalendarResponse.CalendarGroupEvent(e.eventId(), e.groupId(), e.title(), e.startAt(),
                        e.endAt()))
                .toList();

        return new CalendarResponse(
                start,
                end,
                userZone.getId(),
                fixedEvents,
                sessions,
                conflicts,
                groupEvents
        );
    }

    @Override
    @Transactional(readOnly = true)
    public List<AgendaItem> agenda(Long userId, Instant start, Instant end) {
        if (userId == null || start == null || end == null || !start.isBefore(end)
                || DateUtils.exceedsMaxQueryRange(start, end)) {
            return List.of();
        }
        CalendarResponse calendar = getCalendar(userId, start, end);
        List<AgendaItem> items = new ArrayList<>();
        for (CalendarResponse.CalendarFixedEvent event : calendar.fixedEvents()) {
            items.add(new AgendaItem(AgendaKind.FIXED_EVENT, event.title(), event.startAt(), event.endAt(), false));
        }
        for (CalendarResponse.CalendarGroupEvent event : calendar.groupEvents()) {
            items.add(new AgendaItem(AgendaKind.GROUP_EVENT, event.title(), event.startAt(), event.endAt(), false));
        }
        for (CalendarSession session : calendar.sessions()) {
            items.add(new AgendaItem(AgendaKind.SESSION, session.taskTitle(), session.startAt(), session.endAt(),
                    "COMPLETED".equals(session.status())));
        }
        items.sort(Comparator.comparing(AgendaItem::startAt)
                .thenComparing(AgendaItem::endAt)
                .thenComparing(AgendaItem::kind));
        return items;
    }

    @Override
    @Transactional(readOnly = true)
    public List<TimeRange> busyIntervals(Long userId, Instant start, Instant end) {
        if (start == null || end == null || !start.isBefore(end)) {
            return List.of();
        }

        List<TimeRange> combined = new ArrayList<>(fixedEventService.expandMergedOccurrences(userId, start, end));

        for (ScheduledSession session : fetchCommittedSessions(userId, start, end)) {
            Instant clippedStart = session.startAt().isAfter(start) ? session.startAt() : start;
            if (!session.occupiesTime()) {
                continue;
            }
            Instant clippedEnd = session.busyEnd().isBefore(end) ? session.busyEnd() : end;
            if (clippedStart.isBefore(clippedEnd)) {
                combined.add(new TimeRange(clippedStart, clippedEnd));
            }
        }

        // Accepted shared group events occupy time for the invitee (ranges only, no title).
        GroupEventApi groupEventApi = groupEvents();
        if (groupEventApi != null) {
            for (TimeRange reserved : groupEventApi.reservedIntervals(userId, start, end)) {
                Instant clippedStart = reserved.start().isAfter(start) ? reserved.start() : start;
                Instant clippedEnd = reserved.end().isBefore(end) ? reserved.end() : end;
                if (clippedStart.isBefore(clippedEnd)) {
                    combined.add(new TimeRange(clippedStart, clippedEnd));
                }
            }
        }

        return AvailabilityService.mergeRanges(combined);
    }

    private List<ScheduledSession> fetchCommittedSessions(Long userId, Instant start, Instant end) {
        ScheduleApi scheduleApi = scheduleApiProvider.getIfAvailable();
        if (scheduleApi == null) {
            return List.of();
        }
        List<ScheduledSession> sessions = scheduleApi.committedSessions(userId, start, end);
        return sessions != null ? sessions : List.of();
    }

    private Map<Long, String> fetchTaskTitles(List<ScheduledSession> sessions) {
        if (sessions.isEmpty()) {
            return Map.of();
        }
        TaskApi taskApi = taskApiProvider.getIfAvailable();
        if (taskApi == null) {
            return Map.of();
        }
        Set<Long> taskIds = sessions.stream()
                .map(ScheduledSession::taskId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        if (taskIds.isEmpty()) {
            return Map.of();
        }
        return taskApi.summaries(taskIds).stream()
                .collect(Collectors.toMap(TaskSummary::taskId, TaskSummary::title, (a, b) -> a));
    }
}