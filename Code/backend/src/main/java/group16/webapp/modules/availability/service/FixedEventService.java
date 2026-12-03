package group16.webapp.modules.availability.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.availability.api.EditScope;
import group16.webapp.modules.availability.api.RecurrenceType;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.availability.dto.CalendarResponse.CalendarFixedEvent;
import group16.webapp.modules.availability.dto.FixedEventPreviewResponse;
import group16.webapp.modules.availability.dto.FixedEventRequest;
import group16.webapp.modules.availability.dto.FixedEventResponse;
import group16.webapp.modules.availability.dto.FixedEventResponse.OverlapCheck;
import group16.webapp.modules.availability.dto.RecurrenceRule;
import group16.webapp.modules.availability.entity.FixedEventEntity;
import group16.webapp.modules.availability.entity.FixedEventExceptionEntity;
import group16.webapp.modules.availability.entity.FixedEventExceptionEntity.Kind;
import group16.webapp.modules.availability.repository.FixedEventExceptionRepository;
import group16.webapp.modules.availability.repository.FixedEventRepository;
import group16.webapp.modules.groupevent.api.GroupEventApi;
import group16.webapp.modules.schedule.api.ConflictCause;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.schedule.api.ScheduledSession;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;
import java.util.regex.Pattern;

/**
 * Personal events: ONCE, WEEKLY and (E1) CUSTOM series with metadata and per-occurrence exceptions. Every consumer of
 * occurrences (Calendar, Common Time busy time, scheduling inputs, warnings) goes through {@link #occurrencesOf}, which
 * uses the one expansion in {@link FixedEventExpander} and then applies the exceptions.
 *
 * <p>Writes take the owner schedule lock first (docs/db/schedule-lock-order.md), write, and revalidate the owner's
 * CONFIRMED sessions in the same transaction. Overlap with other items is advisory: it is returned as a warning and
 * never stops a save.
 */
@Service
public class FixedEventService {

    public static final String WARNING_SESSION_AFFECTED = "SESSION_AFFECTED";
    public static final String WARNING_EVENT_OVERLAP = "EVENT_OVERLAP";

    private static final Pattern URL = Pattern.compile("^https?://\\S+$", Pattern.CASE_INSENSITIVE);
    private static final int DEFAULT_PREVIEW = 20;
    private static final int MAX_PREVIEW = 100;

    private final FixedEventRepository fixedEventRepository;
    private final FixedEventExceptionRepository exceptionRepository;
    private final ObjectProvider<UserApi> userApiProvider;
    private final ObjectProvider<ScheduleApi> scheduleApiProvider;
    private final ObjectProvider<GroupEventApi> groupEventApiProvider;

    /** Hand-built instances (unit tests): no exception store, no group events. */
    public FixedEventService(
            FixedEventRepository fixedEventRepository,
            ObjectProvider<UserApi> userApiProvider,
            ObjectProvider<ScheduleApi> scheduleApiProvider
    ) {
        this(fixedEventRepository, null, userApiProvider, scheduleApiProvider, null);
    }

    @Autowired
    public FixedEventService(
            FixedEventRepository fixedEventRepository,
            FixedEventExceptionRepository exceptionRepository,
            ObjectProvider<UserApi> userApiProvider,
            ObjectProvider<ScheduleApi> scheduleApiProvider,
            ObjectProvider<GroupEventApi> groupEventApiProvider
    ) {
        this.fixedEventRepository = fixedEventRepository;
        this.exceptionRepository = exceptionRepository;
        this.userApiProvider = userApiProvider;
        this.scheduleApiProvider = scheduleApiProvider;
        this.groupEventApiProvider = groupEventApiProvider;
    }

    /** One occurrence after exceptions: what the Calendar shows and what blocks time. */
    record EventOccurrence(FixedEventEntity event, Instant originalStart, Instant start, Instant end,
                           String title, String note, String location, String url, String key) {
    }

    // ---------------------------------------------------------------------------------------------------------
    // Reads
    // ---------------------------------------------------------------------------------------------------------

    @Transactional(readOnly = true)
    public List<FixedEventResponse> listFixedEvents(Long userId) {
        return fixedEventRepository.findByUserIdOrderByCreatedAtAscIdAsc(userId).stream()
                .map(e -> toResponse(e, List.of(), null, null, null))
                .toList();
    }

    @Transactional(readOnly = true)
    public FixedEventResponse getFixedEvent(Long userId, Long eventId) {
        FixedEventEntity entity = fixedEventRepository.findByIdAndUserId(eventId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        return toResponse(entity, List.of(), null, null, null);
    }

    @Transactional(readOnly = true)
    public List<TimeRange> expandMergedOccurrences(Long userId, Instant start, Instant end) {
        if (start == null || end == null || !start.isBefore(end)) {
            return List.of();
        }
        List<FixedEventEntity> events = fixedEventRepository.findByUserId(userId);
        if (events.isEmpty()) {
            return List.of();
        }
        List<TimeRange> raw = new ArrayList<>();
        for (EventOccurrence occ : occurrencesOf(events, resolveUserZone(userId), start, end)) {
            Instant clippedStart = occ.start().isAfter(start) ? occ.start() : start;
            Instant clippedEnd = occ.end().isBefore(end) ? occ.end() : end;
            if (clippedStart.isBefore(clippedEnd)) {
                raw.add(new TimeRange(clippedStart, clippedEnd));
            }
        }
        return AvailabilityService.mergeRanges(raw);
    }

    @Transactional(readOnly = true)
    public List<CalendarFixedEvent> expandCalendarOccurrences(Long userId, Instant start, Instant end, ZoneId userZone) {
        List<FixedEventEntity> events = fixedEventRepository.findByUserId(userId);
        if (events.isEmpty()) {
            return List.of();
        }
        List<CalendarFixedEvent> result = new ArrayList<>();
        for (EventOccurrence occ : occurrencesOf(events, userZone, start, end)) {
            result.add(new CalendarFixedEvent(occ.event().getId(), occ.title(), occ.event().getRecurrenceType(),
                    occ.start(), occ.end(), occ.key(), occ.location(), occ.url()));
        }
        result.sort(Comparator.comparing(CalendarFixedEvent::startAt)
                .thenComparing(CalendarFixedEvent::endAt)
                .thenComparing(CalendarFixedEvent::fixedEventId));
        return result;
    }

    /** The one occurrence expansion: series rule, then the single-occurrence exceptions of each event. */
    List<EventOccurrence> occurrencesOf(List<FixedEventEntity> events, ZoneId ownerZone, Instant ws, Instant we) {
        Map<Long, List<FixedEventExceptionEntity>> exceptions = new HashMap<>();
        if (exceptionRepository != null && !events.isEmpty()) {
            for (FixedEventExceptionEntity x : exceptionRepository.findByFixedEventIdIn(
                    events.stream().map(FixedEventEntity::getId).toList())) {
                exceptions.computeIfAbsent(x.getFixedEventId(), k -> new ArrayList<>()).add(x);
            }
        }
        List<EventOccurrence> result = new ArrayList<>();
        for (FixedEventEntity event : events) {
            result.addAll(occurrencesOf(event, exceptions.getOrDefault(event.getId(), List.of()), ownerZone, ws, we));
        }
        return result;
    }

    private List<EventOccurrence> occurrencesOf(FixedEventEntity event, List<FixedEventExceptionEntity> exceptions,
                                                ZoneId ownerZone, Instant ws, Instant we) {
        ZoneId zone = FixedEventExpander.zoneOf(event, ownerZone);
        Map<Instant, FixedEventExceptionEntity> byOriginal = new HashMap<>();
        for (FixedEventExceptionEntity x : exceptions) {
            byOriginal.put(x.getOriginalStartAt(), x);
        }
        List<EventOccurrence> result = new ArrayList<>();
        java.util.Set<Instant> seen = new java.util.HashSet<>();
        for (FixedEventExpander.Occurrence occ : FixedEventExpander.expand(event, ownerZone, ws, we)) {
            seen.add(occ.originalStart());
            FixedEventExceptionEntity x = byOriginal.get(occ.originalStart());
            if (x == null) {
                result.add(plain(event, occ, zone));
            } else if (x.getKind() == Kind.OVERRIDE && x.getStartAt().isBefore(we) && x.getEndAt().isAfter(ws)) {
                result.add(overridden(event, occ.originalStart(), x, zone));
            }
        }
        // An occurrence moved into the window from outside it.
        for (FixedEventExceptionEntity x : exceptions) {
            if (x.getKind() == Kind.OVERRIDE && !seen.contains(x.getOriginalStartAt())
                    && x.getStartAt().isBefore(we) && x.getEndAt().isAfter(ws)
                    && FixedEventExpander.generates(event, ownerZone, x.getOriginalStartAt())) {
                result.add(overridden(event, x.getOriginalStartAt(), x, zone));
            }
        }
        return result;
    }

    private static EventOccurrence plain(FixedEventEntity event, FixedEventExpander.Occurrence occ, ZoneId zone) {
        return new EventOccurrence(event, occ.originalStart(), occ.start(), occ.end(), event.getTitle(),
                event.getNote(), event.getLocation(), event.getUrl(), FixedEventExpander.keyOf(occ.originalStart(), zone));
    }

    private static EventOccurrence overridden(FixedEventEntity event, Instant original, FixedEventExceptionEntity x,
                                              ZoneId zone) {
        return new EventOccurrence(event, original, x.getStartAt(), x.getEndAt(),
                x.getTitle() != null ? x.getTitle() : event.getTitle(),
                x.getNote() != null ? x.getNote() : event.getNote(),
                x.getLocation() != null ? x.getLocation() : event.getLocation(),
                x.getUrl() != null ? x.getUrl() : event.getUrl(),
                FixedEventExpander.keyOf(original, zone));
    }

    // ---------------------------------------------------------------------------------------------------------
    // Writes
    // ---------------------------------------------------------------------------------------------------------

    /**
     * WP-5: takes the owner's schedule lock before the write (lock order: owner lock, then everything else). Shared
     * with {@link AvailabilityService}, which writes the same owner's scheduling inputs.
     */
    void lockOwnerForSourceWrite(Long userId) {
        ScheduleApi scheduleApi = scheduleApiProvider.getIfAvailable();
        if (scheduleApi != null) {
            scheduleApi.lockOwnersForSourceWrite(List.of(userId));
        }
    }

    /** WP-5: revalidates the owner's CONFIRMED sessions after the write (same transaction, owner lock held). */
    void sourcesChanged(Long userId, ConflictCause cause) {
        ScheduleApi scheduleApi = scheduleApiProvider.getIfAvailable();
        if (scheduleApi != null) {
            scheduleApi.sourcesChanged(userId, cause);
        }
    }

    @Transactional
    public FixedEventResponse createFixedEvent(Long userId, FixedEventRequest request) {
        ZoneId userZone = resolveUserZone(userId);
        validateRequest(request, userZone, true);
        lockOwnerForSourceWrite(userId);

        FixedEventEntity entity = new FixedEventEntity();
        entity.setUserId(userId);
        applyRequest(entity, request, userZone);

        FixedEventEntity saved = fixedEventRepository.saveAndFlush(entity);
        sourcesChanged(userId, ConflictCause.FIXED_EVENT);
        return respond(userId, saved, userZone, null, 0, null);
    }

    @Transactional
    public FixedEventResponse updateFixedEvent(Long userId, Long eventId, FixedEventRequest request) {
        EditScope scope = request.scope() == null ? EditScope.ALL : request.scope();
        ZoneId userZone = resolveUserZone(userId);
        validateRequest(request, userZone, scope != EditScope.THIS_ONLY);
        lockOwnerForSourceWrite(userId);

        FixedEventEntity entity = fixedEventRepository.findByIdAndUserId(eventId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        Instant now = Instant.now();

        FixedEventResponse response;
        if (scope == EditScope.ALL) {
            response = updateAll(userId, entity, request, userZone, now);
        } else {
            if (entity.getRecurrenceType() == RecurrenceType.ONCE) {
                throw fieldError("scope", "A one-time event has no other occurrences");
            }
            Instant original = requireOccurrence(entity, userZone, request.occurrenceKey());
            response = scope == EditScope.THIS_ONLY
                    ? updateOne(userId, entity, request, original, userZone)
                    : updateFollowing(userId, entity, request, original, userZone);
        }
        sourcesChanged(userId, ConflictCause.FIXED_EVENT);
        return response;
    }

    @Transactional
    public void deleteFixedEvent(Long userId, Long eventId) {
        deleteFixedEvent(userId, eventId, null, null);
    }

    @Transactional
    public void deleteFixedEvent(Long userId, Long eventId, EditScope requestedScope, String occurrenceKey) {
        EditScope scope = requestedScope == null ? EditScope.ALL : requestedScope;
        ZoneId userZone = resolveUserZone(userId);
        lockOwnerForSourceWrite(userId);
        FixedEventEntity entity = fixedEventRepository.findByIdAndUserId(eventId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        Instant now = Instant.now();

        if (scope == EditScope.ALL) {
            Instant boundary = entity.getRecurrenceType() == RecurrenceType.ONCE ? null
                    : firstUpcoming(entity, userZone, now);
            // Nothing upcoming (or nothing before the first upcoming occurrence): there is no history to keep.
            if (boundary == null || FixedEventExpander.countBefore(entity, userZone, boundary) == 0) {
                removeEvent(entity);
            } else {
                truncateBefore(entity, boundary, userZone);
                deleteExceptionsFrom(entity.getId(), boundary);
                fixedEventRepository.saveAndFlush(entity);
            }
        } else {
            if (entity.getRecurrenceType() == RecurrenceType.ONCE) {
                throw fieldError("scope", "A one-time event has no other occurrences");
            }
            Instant original = requireOccurrence(entity, userZone, occurrenceKey);
            if (scope == EditScope.THIS_ONLY) {
                FixedEventExceptionEntity x = exceptionFor(entity.getId(), original);
                x.setKind(Kind.CANCELLED);
                x.setStartAt(null);
                x.setEndAt(null);
                x.setTitle(null);
                x.setNote(null);
                x.setLocation(null);
                x.setUrl(null);
                exceptionRepository.saveAndFlush(x);
            } else if (FixedEventExpander.countBefore(entity, userZone, original) == 0) {
                removeEvent(entity);
            } else {
                truncateBefore(entity, original, userZone);
                deleteExceptionsFrom(entity.getId(), original);
                fixedEventRepository.saveAndFlush(entity);
            }
        }
        sourcesChanged(userId, ConflictCause.FIXED_EVENT);
    }

    /** Previews a request without saving it: the first occurrences and what an edit would drop. */
    @Transactional(readOnly = true)
    public FixedEventPreviewResponse preview(Long userId, FixedEventRequest request, Long existingEventId, Integer limit) {
        ZoneId userZone = resolveUserZone(userId);
        validateRequest(request, userZone, true);
        int max = limit == null ? DEFAULT_PREVIEW : Math.max(1, Math.min(MAX_PREVIEW, limit));

        FixedEventEntity transientEvent = new FixedEventEntity();
        transientEvent.setUserId(userId);
        applyRequest(transientEvent, request, userZone);
        ZoneId zone = FixedEventExpander.zoneOf(transientEvent, userZone);

        Instant now = Instant.now();
        Instant from = switch (transientEvent.getRecurrenceType()) {
            case WEEKLY -> now;
            default -> transientEvent.getStartAt();
        };
        if (existingEventId != null && transientEvent.getRecurrenceType() != RecurrenceType.ONCE && from.isBefore(now)) {
            from = now;
        }
        List<FixedEventExpander.Occurrence> all = FixedEventExpander.expand(transientEvent, userZone, from,
                from.plus(DateUtils.MAX_QUERY_RANGE));
        List<FixedEventPreviewResponse.PreviewOccurrence> shown = all.stream().limit(max)
                .map(o -> new FixedEventPreviewResponse.PreviewOccurrence(
                        FixedEventExpander.keyOf(o.originalStart(), zone), o.start(), o.end()))
                .toList();

        int dropped = 0;
        if (existingEventId != null && exceptionRepository != null) {
            FixedEventEntity existing = fixedEventRepository.findByIdAndUserId(existingEventId, userId)
                    .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
            Instant boundary = request.scope() == EditScope.THIS_AND_FOLLOWING
                    ? requireOccurrence(existing, userZone, request.occurrenceKey())
                    : request.scope() == EditScope.THIS_ONLY ? null : now;
            if (boundary != null) {
                for (FixedEventExceptionEntity x : exceptionRepository.findByFixedEventId(existingEventId)) {
                    if (!x.getOriginalStartAt().isBefore(boundary)
                            && !FixedEventExpander.generates(transientEvent, userZone, x.getOriginalStartAt())) {
                        dropped++;
                    }
                }
            }
        }
        return new FixedEventPreviewResponse(shown, all.size() > max, dropped);
    }

    // ---- scoped writes ------------------------------------------------------------------------------------

    /** ALL: the part that has not started; what already happened is kept in a truncated copy of the old series. */
    private FixedEventResponse updateAll(Long userId, FixedEventEntity entity, FixedEventRequest request,
                                         ZoneId userZone, Instant now) {
        Long pastSeriesId = null;
        LocalDate visibleFrom = null;
        Instant boundary = null;
        if (entity.getRecurrenceType() != RecurrenceType.ONCE) {
            boundary = firstUpcoming(entity, userZone, now);
            int past = FixedEventExpander.countBefore(entity, userZone, boundary == null ? now : boundary);
            if (past > 0) {
                if (boundary == null) {
                    throw new AppException(ErrorCode.DATA_CONFLICT, "This series has no upcoming occurrence to edit");
                }
                FixedEventEntity history = copyOf(entity);
                truncateBefore(history, boundary, userZone);
                history = fixedEventRepository.saveAndFlush(history);
                pastSeriesId = history.getId();
                for (FixedEventExceptionEntity x : exceptionRepository.findByFixedEventId(entity.getId())) {
                    if (x.getOriginalStartAt().isBefore(boundary)) {
                        x.setFixedEventId(history.getId());
                        exceptionRepository.save(x);
                    }
                }
                visibleFrom = LocalDate.ofInstant(boundary, FixedEventExpander.zoneOf(entity, userZone));
            }
        }
        applyRequest(entity, request, userZone);
        if (visibleFrom != null && entity.getRecurrenceType() != RecurrenceType.ONCE) {
            // The occurrences before the boundary now belong to the truncated copy.
            if (entity.getEffectiveFrom() == null || entity.getEffectiveFrom().isBefore(visibleFrom)) {
                entity.setEffectiveFrom(visibleFrom);
            }
        }
        FixedEventEntity saved = fixedEventRepository.saveAndFlush(entity);
        int dropped = dropOrphans(saved, userZone, boundary);
        return respond(userId, saved, userZone, null, dropped, pastSeriesId);
    }

    /** THIS_ONLY: this occurrence alone is moved or relabelled; the series is unchanged. */
    private FixedEventResponse updateOne(Long userId, FixedEventEntity entity, FixedEventRequest request,
                                         Instant original, ZoneId userZone) {
        if (request.startAt() == null || request.endAt() == null) {
            throw fieldError(request.startAt() == null ? "startAt" : "endAt", "is required for this occurrence");
        }
        if (!request.startAt().isBefore(request.endAt())) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
        FixedEventExceptionEntity x = exceptionFor(entity.getId(), original);
        x.setKind(Kind.OVERRIDE);
        x.setStartAt(request.startAt());
        x.setEndAt(request.endAt());
        x.setTitle(differs(request.title().trim(), entity.getTitle()));
        x.setNote(differs(request.note(), entity.getNote()));
        x.setLocation(differs(blankToNull(request.location()), entity.getLocation()));
        x.setUrl(differs(blankToNull(request.url()), entity.getUrl()));
        exceptionRepository.saveAndFlush(x);
        return respond(userId, entity, userZone, new TimeRange(request.startAt(), request.endAt()), 0, null);
    }

    /** THIS_AND_FOLLOWING: the old series ends before this occurrence; a new series starts here. */
    private FixedEventResponse updateFollowing(Long userId, FixedEventEntity entity, FixedEventRequest request,
                                               Instant original, ZoneId userZone) {
        if (FixedEventExpander.countBefore(entity, userZone, original) == 0) {
            FixedEventEntity saved = null;
            applyRequest(entity, request, userZone);
            saved = fixedEventRepository.saveAndFlush(entity);
            return respond(userId, saved, userZone, null, dropOrphans(saved, userZone, original), null);
        }
        FixedEventEntity created = new FixedEventEntity();
        created.setUserId(userId);
        applyRequest(created, request, userZone);
        // The old series is cut before the exceptions are inspected: it keeps only what happened before.
        truncateBefore(entity, original, userZone);
        fixedEventRepository.saveAndFlush(entity);
        created = fixedEventRepository.saveAndFlush(created);

        int dropped = 0;
        for (FixedEventExceptionEntity x : exceptionRepository.findByFixedEventId(entity.getId())) {
            if (x.getOriginalStartAt().isBefore(original)) {
                continue;
            }
            if (FixedEventExpander.generates(created, userZone, x.getOriginalStartAt())
                    && !x.getOriginalStartAt().equals(original)) {
                x.setFixedEventId(created.getId());
                exceptionRepository.save(x);
            } else {
                exceptionRepository.delete(x);
                dropped++;
            }
        }
        exceptionRepository.flush();
        return respond(userId, created, userZone, null, dropped, entity.getId());
    }

    /** Deletes single-occurrence changes of a freshly edited series that its new rule no longer generates. */
    private int dropOrphans(FixedEventEntity event, ZoneId userZone, Instant boundary) {
        if (exceptionRepository == null) {
            return 0;
        }
        int dropped = 0;
        for (FixedEventExceptionEntity x : exceptionRepository.findByFixedEventId(event.getId())) {
            if (boundary != null && x.getOriginalStartAt().isBefore(boundary)) {
                continue;
            }
            if (!FixedEventExpander.generates(event, userZone, x.getOriginalStartAt())) {
                exceptionRepository.delete(x);
                dropped++;
            }
        }
        exceptionRepository.flush();
        return dropped;
    }

    /** Ends the series before {@code boundary}: COUNT keeps the occurrences before it, the others end the day before. */
    private void truncateBefore(FixedEventEntity event, Instant boundary, ZoneId userZone) {
        ZoneId zone = FixedEventExpander.zoneOf(event, userZone);
        LocalDate lastDate = LocalDate.ofInstant(boundary, zone).minusDays(1);
        if (event.getRecurrenceType() == RecurrenceType.CUSTOM && "COUNT".equals(event.getRecEndMode())) {
            event.setRecCount(FixedEventExpander.countBefore(event, userZone, boundary));
            return;
        }
        if (event.getRecurrenceType() == RecurrenceType.CUSTOM) {
            event.setRecEndMode("UNTIL");
            event.setRecCount(null);
        }
        event.setEffectiveUntil(lastDate);
    }

    private void removeEvent(FixedEventEntity entity) {
        if (exceptionRepository != null) {
            exceptionRepository.deleteAll(exceptionRepository.findByFixedEventId(entity.getId()));
        }
        fixedEventRepository.delete(entity);
        fixedEventRepository.flush();
    }

    private void deleteExceptionsFrom(Long eventId, Instant boundary) {
        for (FixedEventExceptionEntity x : exceptionRepository.findByFixedEventId(eventId)) {
            if (!x.getOriginalStartAt().isBefore(boundary)) {
                exceptionRepository.delete(x);
            }
        }
        exceptionRepository.flush();
    }

    private FixedEventExceptionEntity exceptionFor(Long eventId, Instant original) {
        return exceptionRepository.findByFixedEventIdAndOriginalStartAt(eventId, original).orElseGet(() -> {
            FixedEventExceptionEntity x = new FixedEventExceptionEntity();
            x.setFixedEventId(eventId);
            x.setOriginalStartAt(original);
            return x;
        });
    }

    /** First generated occurrence that has not started at {@code now} (exceptions ignored), or null. */
    private Instant firstUpcoming(FixedEventEntity event, ZoneId userZone, Instant now) {
        return FixedEventExpander.expand(event, userZone, now, now.plus(Duration.ofDays(3660))).stream()
                .map(FixedEventExpander.Occurrence::originalStart)
                .filter(s -> !s.isBefore(now))
                .findFirst().orElse(null);
    }

    private Instant requireOccurrence(FixedEventEntity event, ZoneId userZone, String key) {
        Instant original = FixedEventExpander.parseKey(key);
        if (original == null) {
            throw fieldError("occurrenceKey", "is required and must be an offset date-time");
        }
        if (!FixedEventExpander.generates(event, userZone, original)) {
            throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
        }
        return original;
    }

    private static FixedEventEntity copyOf(FixedEventEntity e) {
        FixedEventEntity c = new FixedEventEntity();
        c.setUserId(e.getUserId());
        c.setTitle(e.getTitle());
        c.setNote(e.getNote());
        c.setRecurrenceType(e.getRecurrenceType());
        c.setDayOfWeek(e.getDayOfWeek());
        c.setStartTime(e.getStartTime());
        c.setEndTime(e.getEndTime());
        c.setStartAt(e.getStartAt());
        c.setEndAt(e.getEndAt());
        c.setEffectiveFrom(e.getEffectiveFrom());
        c.setEffectiveUntil(e.getEffectiveUntil());
        c.setTimeZone(e.getTimeZone());
        c.setLocation(e.getLocation());
        c.setUrl(e.getUrl());
        c.setRecUnit(e.getRecUnit());
        c.setRecInterval(e.getRecInterval());
        c.setRecWeekdays(e.getRecWeekdays());
        c.setRecMonthMode(e.getRecMonthMode());
        c.setRecMonthDay(e.getRecMonthDay());
        c.setRecNth(e.getRecNth());
        c.setRecNthWeekday(e.getRecNthWeekday());
        c.setRecEndMode(e.getRecEndMode());
        c.setRecCount(e.getRecCount());
        return c;
    }

    private static String differs(String value, String series) {
        return value == null || Objects.equals(value, series) ? null : value;
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    // ---------------------------------------------------------------------------------------------------------
    // Validation
    // ---------------------------------------------------------------------------------------------------------

    private static AppException fieldError(String field, String message) {
        return new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(),
                new LinkedHashMap<>(Map.of(field, message)));
    }

    /**
     * Fields of the other recurrence type must be absent (null) and the fields of this type present; every
     * offending field is reported in one 400 INVALID_INPUT with data = { field: message } (BUG-06). Ordering
     * (start before end, effectiveFrom not after effectiveUntil) is 400 INVALID_TIME_RANGE. {@code full} is false for a
     * single-occurrence edit, which only needs the occurrence's own times.
     */
    private void validateRequest(FixedEventRequest request, ZoneId userZone, boolean full) {
        Map<String, String> errors = new LinkedHashMap<>();
        if (request.url() != null && !request.url().isBlank() && !URL.matcher(request.url().trim()).matches()) {
            errors.put("url", "must be an http or https link");
        }
        if (request.timeZone() != null && !DateUtils.isValidTimezone(request.timeZone())) {
            errors.put("timeZone", "must be a valid IANA time zone such as Asia/Ho_Chi_Minh");
        }
        if (!full) {
            if (!errors.isEmpty()) {
                throw new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(), errors);
            }
            return;
        }
        if (request.effectiveFrom() != null && request.effectiveUntil() != null
                && request.effectiveFrom().isAfter(request.effectiveUntil())) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }

        RecurrenceType type = request.recurrenceType();
        if (type == RecurrenceType.ONCE) {
            notAllowed(errors, type, "dayOfWeek", request.dayOfWeek());
            notAllowed(errors, type, "startTime", request.startTime());
            notAllowed(errors, type, "endTime", request.endTime());
            notAllowed(errors, type, "rule", request.rule());
            required(errors, type, "startAt", request.startAt());
            required(errors, type, "endAt", request.endAt());
        } else if (type == RecurrenceType.WEEKLY) {
            notAllowed(errors, type, "startAt", request.startAt());
            notAllowed(errors, type, "endAt", request.endAt());
            notAllowed(errors, type, "rule", request.rule());
            required(errors, type, "dayOfWeek", request.dayOfWeek());
            required(errors, type, "startTime", request.startTime());
            required(errors, type, "endTime", request.endTime());
        } else {
            notAllowed(errors, type, "dayOfWeek", request.dayOfWeek());
            notAllowed(errors, type, "startTime", request.startTime());
            notAllowed(errors, type, "endTime", request.endTime());
            notAllowed(errors, type, "effectiveFrom", request.effectiveFrom());
            notAllowed(errors, type, "effectiveUntil", request.effectiveUntil());
            required(errors, type, "startAt", request.startAt());
            required(errors, type, "endAt", request.endAt());
            required(errors, type, "rule", request.rule());
            if (request.rule() != null) {
                validateRule(errors, request, userZone);
            }
        }
        if (!errors.isEmpty()) {
            throw new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(), errors);
        }

        if (type != RecurrenceType.WEEKLY && !request.startAt().isBefore(request.endAt())) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
        if (type == RecurrenceType.WEEKLY && !request.startTime().isBefore(request.endTime())) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
        if (type == RecurrenceType.CUSTOM) {
            if (Duration.between(request.startAt(), request.endAt()).compareTo(Duration.ofHours(24)) > 0) {
                throw new AppException(ErrorCode.INVALID_TIME_RANGE);
            }
            RecurrenceRule rule = request.rule();
            ZoneId zone = zoneFor(request, userZone);
            if (rule.endMode() == RecurrenceRule.EndMode.UNTIL
                    && rule.until().isBefore(LocalDate.ofInstant(request.startAt(), zone))) {
                throw new AppException(ErrorCode.INVALID_TIME_RANGE);
            }
        }
    }

    private static void validateRule(Map<String, String> errors, FixedEventRequest request, ZoneId userZone) {
        RecurrenceRule r = request.rule();
        if (r.unit() == null) {
            errors.put("rule.unit", "is required");
            return;
        }
        if (r.unit() != RecurrenceRule.Unit.WEEK && r.weekdays() != null && !r.weekdays().isEmpty()) {
            errors.put("rule.weekdays", "is only allowed when unit is WEEK");
        }
        if (r.unit() != RecurrenceRule.Unit.MONTH) {
            if (r.monthMode() != null) errors.put("rule.monthMode", "is only allowed when unit is MONTH");
            if (r.monthDay() != null) errors.put("rule.monthDay", "is only allowed when unit is MONTH");
            if (r.nth() != null) errors.put("rule.nth", "is only allowed when unit is MONTH");
            if (r.nthWeekday() != null) errors.put("rule.nthWeekday", "is only allowed when unit is MONTH");
        } else if (r.monthMode() == RecurrenceRule.MonthMode.NTH_WEEKDAY) {
            if (r.monthDay() != null) errors.put("rule.monthDay", "is not allowed when monthMode is NTH_WEEKDAY");
            if (r.nth() != null && (r.nth() == 0)) errors.put("rule.nth", "must be 1-5 or -1 (last)");
        } else {
            if (r.nth() != null) errors.put("rule.nth", "is only allowed when monthMode is NTH_WEEKDAY");
            if (r.nthWeekday() != null) errors.put("rule.nthWeekday", "is only allowed when monthMode is NTH_WEEKDAY");
        }
        RecurrenceRule.EndMode end = r.endMode() == null ? RecurrenceRule.EndMode.NEVER : r.endMode();
        if (end == RecurrenceRule.EndMode.UNTIL && r.until() == null) errors.put("rule.until", "is required when endMode is UNTIL");
        if (end != RecurrenceRule.EndMode.UNTIL && r.until() != null) errors.put("rule.until", "is only allowed when endMode is UNTIL");
        if (end == RecurrenceRule.EndMode.COUNT && r.count() == null) errors.put("rule.count", "is required when endMode is COUNT");
        if (end != RecurrenceRule.EndMode.COUNT && r.count() != null) errors.put("rule.count", "is only allowed when endMode is COUNT");
    }

    private static void notAllowed(Map<String, String> errors, RecurrenceType type, String field, Object value) {
        if (value != null) {
            errors.put(field, "must be empty when recurrenceType is " + type);
        }
    }

    private static void required(Map<String, String> errors, RecurrenceType type, String field, Object value) {
        if (value == null) {
            errors.put(field, "is required when recurrenceType is " + type);
        }
    }

    private static ZoneId zoneFor(FixedEventRequest request, ZoneId userZone) {
        return request.timeZone() != null ? ZoneId.of(request.timeZone()) : userZone;
    }

    private void applyRequest(FixedEventEntity entity, FixedEventRequest request, ZoneId userZone) {
        entity.setTitle(request.title().trim());
        entity.setNote(request.note());
        entity.setRecurrenceType(request.recurrenceType());
        entity.setLocation(blankToNull(request.location()));
        entity.setUrl(blankToNull(request.url()));
        entity.setTimeZone(request.timeZone());
        clearRule(entity);

        if (request.recurrenceType() == RecurrenceType.ONCE) {
            entity.setEffectiveFrom(request.effectiveFrom());
            entity.setEffectiveUntil(request.effectiveUntil());
            entity.setStartAt(request.startAt());
            entity.setEndAt(request.endAt());
            entity.setDayOfWeek(null);
            entity.setStartTime(null);
            entity.setEndTime(null);
        } else if (request.recurrenceType() == RecurrenceType.WEEKLY) {
            entity.setEffectiveFrom(request.effectiveFrom());
            entity.setEffectiveUntil(request.effectiveUntil());
            entity.setDayOfWeek(request.dayOfWeek().shortValue());
            entity.setStartTime(request.startTime());
            entity.setEndTime(request.endTime());
            entity.setStartAt(null);
            entity.setEndAt(null);
        } else {
            // CUSTOM: effectiveFrom is internal (the first visible date after an edit of "all"), kept as it is.
            entity.setDayOfWeek(null);
            entity.setStartTime(null);
            entity.setEndTime(null);
            entity.setStartAt(request.startAt());
            entity.setEndAt(request.endAt());
            ZoneId zone = zoneFor(request, userZone);
            entity.setTimeZone(zone.getId());
            applyRule(entity, request.rule(), request.startAt().atZone(zone).toLocalDate());
        }
    }

    private static void clearRule(FixedEventEntity e) {
        e.setRecUnit(null);
        e.setRecInterval(null);
        e.setRecWeekdays(null);
        e.setRecMonthMode(null);
        e.setRecMonthDay(null);
        e.setRecNth(null);
        e.setRecNthWeekday(null);
        e.setRecEndMode(null);
        e.setRecCount(null);
    }

    /** Stores the rule with every default filled in, so a stored series never depends on a later default. */
    private static void applyRule(FixedEventEntity e, RecurrenceRule r, LocalDate firstDate) {
        e.setRecUnit(r.unit().name());
        e.setRecInterval(r.interval() == null ? 1 : r.interval());
        if (r.unit() == RecurrenceRule.Unit.WEEK) {
            TreeSet<Integer> days = new TreeSet<>(r.weekdays() == null ? List.of() : r.weekdays());
            if (days.isEmpty()) {
                days.add(firstDate.getDayOfWeek().getValue());
            }
            e.setRecWeekdays(String.join(",", days.stream().map(String::valueOf).toList()));
        } else if (r.unit() == RecurrenceRule.Unit.MONTH) {
            RecurrenceRule.MonthMode mode = r.monthMode() == null ? RecurrenceRule.MonthMode.DAY_OF_MONTH : r.monthMode();
            e.setRecMonthMode(mode.name());
            if (mode == RecurrenceRule.MonthMode.DAY_OF_MONTH) {
                e.setRecMonthDay((short) (r.monthDay() == null ? firstDate.getDayOfMonth() : r.monthDay()));
            } else {
                e.setRecNth((short) (r.nth() == null ? (firstDate.getDayOfMonth() - 1) / 7 + 1 : r.nth()));
                e.setRecNthWeekday((short) (r.nthWeekday() == null ? firstDate.getDayOfWeek().getValue() : r.nthWeekday()));
            }
        }
        RecurrenceRule.EndMode end = r.endMode() == null ? RecurrenceRule.EndMode.NEVER : r.endMode();
        e.setRecEndMode(end.name());
        e.setEffectiveUntil(end == RecurrenceRule.EndMode.UNTIL ? r.until() : null);
        e.setRecCount(end == RecurrenceRule.EndMode.COUNT ? r.count() : null);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Warnings and responses
    // ---------------------------------------------------------------------------------------------------------

    /**
     * Builds the response of a write with its advisory warnings: SESSION_AFFECTED (overlaps a CONFIRMED or COMPLETED
     * session) and EVENT_OVERLAP (overlaps another personal event or an accepted group event). The range checked is
     * returned in {@code overlapCheck}. {@code onlyOccurrence} limits the check to one edited occurrence.
     */
    private FixedEventResponse respond(Long userId, FixedEventEntity event, ZoneId userZone, TimeRange onlyOccurrence,
                                       int dropped, Long pastSeriesId) {
        Instant from;
        Instant until;
        List<TimeRange> mine;
        if (onlyOccurrence != null) {
            from = onlyOccurrence.start();
            until = onlyOccurrence.end();
            mine = List.of(onlyOccurrence);
        } else {
            Instant now = Instant.now();
            if (event.getRecurrenceType() == RecurrenceType.ONCE) {
                from = event.getStartAt();
                until = event.getEndAt();
            } else {
                ZoneId zone = FixedEventExpander.zoneOf(event, userZone);
                from = LocalDate.ofInstant(now, zone).atStartOfDay(zone).toInstant();
                until = from.plus(DateUtils.MAX_QUERY_RANGE);
            }
            mine = new ArrayList<>();
            for (FixedEventExpander.Occurrence o : FixedEventExpander.expand(event, userZone, from, until)) {
                mine.add(new TimeRange(o.start(), o.end()));
            }
        }
        if (mine.isEmpty() || !from.isBefore(until)) {
            return toResponse(event, List.of(), null, dropped, pastSeriesId);
        }

        List<String> warnings = new ArrayList<>();
        ScheduleApi scheduleApi = scheduleApiProvider.getIfAvailable();
        List<ScheduledSession> committed = scheduleApi == null ? List.of() : scheduleApi.committedSessions(userId, from, until);
        if (committed != null && mine.stream().anyMatch(o -> committed.stream().anyMatch(s ->
                s.occupiesTime() && o.start().isBefore(s.busyEnd()) && o.end().isAfter(s.startAt())))) {
            warnings.add(WARNING_SESSION_AFFECTED);
        }

        List<TimeRange> others = new ArrayList<>();
        List<FixedEventEntity> siblings = new ArrayList<>(fixedEventRepository.findByUserId(userId));
        siblings.removeIf(e -> Objects.equals(e.getId(), event.getId()));
        for (EventOccurrence o : occurrencesOf(siblings, userZone, from, until)) {
            others.add(new TimeRange(o.start(), o.end()));
        }
        GroupEventApi groupEvents = groupEventApiProvider == null ? null : groupEventApiProvider.getIfAvailable();
        if (groupEvents != null) {
            others.addAll(groupEvents.reservedIntervals(userId, from, until));
        }
        int overlapping = (int) mine.stream().filter(o -> others.stream()
                .anyMatch(x -> o.start().isBefore(x.end()) && o.end().isAfter(x.start()))).count();
        if (overlapping > 0) {
            warnings.add(WARNING_EVENT_OVERLAP);
        }
        return toResponse(event, warnings, new OverlapCheck(from, until, overlapping), dropped, pastSeriesId);
    }

    ZoneId resolveUserZone(Long userId) {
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

    private FixedEventResponse toResponse(FixedEventEntity entity, List<String> warnings, OverlapCheck overlap,
                                          Integer dropped, Long pastSeriesId) {
        return new FixedEventResponse(
                entity.getId(),
                entity.getTitle(),
                entity.getNote(),
                entity.getRecurrenceType(),
                entity.getDayOfWeek() != null ? entity.getDayOfWeek().intValue() : null,
                entity.getStartTime(),
                entity.getEndTime(),
                entity.getStartAt(),
                entity.getEndAt(),
                entity.getEffectiveFrom(),
                entity.getEffectiveUntil(),
                warnings,
                entity.getCreatedAt(),
                entity.getUpdatedAt(),
                entity.getTimeZone(),
                entity.getLocation(),
                entity.getUrl(),
                ruleOf(entity),
                overlap,
                dropped,
                pastSeriesId
        );
    }

    private static RecurrenceRule ruleOf(FixedEventEntity e) {
        if (e.getRecurrenceType() != RecurrenceType.CUSTOM) {
            return null;
        }
        List<Integer> weekdays = e.getRecWeekdays() == null ? null
                : java.util.Arrays.stream(e.getRecWeekdays().split(",")).map(String::trim).map(Integer::valueOf).toList();
        RecurrenceRule.EndMode end = RecurrenceRule.EndMode.valueOf(e.getRecEndMode());
        return new RecurrenceRule(
                RecurrenceRule.Unit.valueOf(e.getRecUnit()),
                e.getRecInterval(),
                weekdays,
                e.getRecMonthMode() == null ? null : RecurrenceRule.MonthMode.valueOf(e.getRecMonthMode()),
                e.getRecMonthDay() == null ? null : e.getRecMonthDay().intValue(),
                e.getRecNth() == null ? null : e.getRecNth().intValue(),
                e.getRecNthWeekday() == null ? null : e.getRecNthWeekday().intValue(),
                end,
                end == RecurrenceRule.EndMode.UNTIL ? e.getEffectiveUntil() : null,
                e.getRecCount());
    }
}
