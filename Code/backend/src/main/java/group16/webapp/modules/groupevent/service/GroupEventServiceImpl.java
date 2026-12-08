package group16.webapp.modules.groupevent.service;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.availability.api.CalendarApi;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.group.api.GroupAccessApi;
import group16.webapp.modules.group.api.GroupMembershipEndListener;
import group16.webapp.modules.group.api.GroupSlotAvailabilityApi;
import group16.webapp.modules.group.dto.CommonTimesResponse.ParticipantStatus;
import group16.webapp.modules.group.dto.CommonTimesResponse.Status;
import group16.webapp.modules.groupevent.api.GroupEventApi;
import group16.webapp.modules.groupevent.api.GroupEventStatus;
import group16.webapp.modules.groupevent.api.InviteeStatus;
import group16.webapp.modules.groupevent.dto.GroupEventConflictData;
import group16.webapp.modules.groupevent.dto.GroupEventCreateRequest;
import group16.webapp.modules.groupevent.dto.GroupEventCreateRequest.ExpectedParticipant;
import group16.webapp.modules.groupevent.dto.GroupEventDetailResponse;
import group16.webapp.modules.groupevent.dto.GroupEventDetailResponse.InviteeItem;
import group16.webapp.modules.groupevent.dto.GroupEventInboxItem;
import group16.webapp.modules.groupevent.dto.GroupEventManageItem;
import group16.webapp.modules.groupevent.dto.GroupEventRespondRequest.Decision;
import group16.webapp.modules.groupevent.entity.GroupEvent;
import group16.webapp.modules.groupevent.entity.GroupEventInvitee;
import group16.webapp.modules.groupevent.entity.GroupEventRequest;
import group16.webapp.modules.groupevent.entity.GroupEventRequestId;
import group16.webapp.modules.groupevent.repository.GroupEventInviteeRepository;
import group16.webapp.modules.groupevent.repository.GroupEventRepository;
import group16.webapp.modules.groupevent.repository.GroupEventRequestRepository;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.task.service.TaskContentNormalizer;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class GroupEventServiceImpl implements GroupEventService, GroupEventApi, GroupMembershipEndListener {

    private static final String REFERENCE_TYPE = "GROUP_EVENT";

    private final GroupEventRepository events;
    private final GroupEventInviteeRepository invitees;
    private final GroupEventRequestRepository requests;
    private final UserApi userApi;
    private final GroupAccessApi groupAccessApi;
    private final GroupSlotAvailabilityApi slotAvailability;
    private final NotificationApi notificationApi;
    private final ObjectProvider<CalendarApi> calendarApiProvider;
    private final ObjectProvider<ScheduleApi> scheduleApiProvider;

    public GroupEventServiceImpl(GroupEventRepository events, GroupEventInviteeRepository invitees,
                                 GroupEventRequestRepository requests, UserApi userApi,
                                 GroupAccessApi groupAccessApi, GroupSlotAvailabilityApi slotAvailability,
                                 NotificationApi notificationApi, ObjectProvider<CalendarApi> calendarApiProvider,
                                 ObjectProvider<ScheduleApi> scheduleApiProvider) {
        this.events = events;
        this.invitees = invitees;
        this.requests = requests;
        this.userApi = userApi;
        this.groupAccessApi = groupAccessApi;
        this.slotAvailability = slotAvailability;
        this.notificationApi = notificationApi;
        this.calendarApiProvider = calendarApiProvider;
        this.scheduleApiProvider = scheduleApiProvider;
    }

    // ---------- create ----------

    @Override
    @Transactional
    public CreateResult create(Long callerId, Long groupId, GroupEventCreateRequest request) {
        requireActiveCaller(callerId);
        groupAccessApi.lockGroupsShared(List.of(groupId));
        groupAccessApi.requireLeader(groupId, callerId);

        // A committed replay is answered before any mutable validation. The key is reserved in this transaction, so
        // a concurrent identical create waits here and a failure below releases the key (nothing is consumed).
        String key = request.idempotencyKey().strip();
        String hash = requestHash(request);
        if (requests.insertIfAbsent(groupId, key, hash) == 0) {
            GroupEventRequest committed = requests.findById(new GroupEventRequestId(groupId, key))
                    .orElseThrow(() -> new AppException(ErrorCode.DATA_CONFLICT));
            if (!committed.getRequestHash().equals(hash)) {
                throw conflict("IDEMPOTENCY_KEY_REUSED", null);
            }
            GroupEvent original = events.findById(committed.getEventId())
                    .orElseThrow(() -> new AppException(ErrorCode.DATA_CONFLICT));
            return new CreateResult(detail(original, callerId), false);
        }

        String title = request.title().strip();
        String description = blankToNull(request.description());
        String url = blankToNull(request.url());
        validateContent(title, description, url);
        Instant start = request.startAt();
        Instant end = request.endAt();
        Duration length = start.isBefore(end) ? Duration.between(start, end) : Duration.ZERO;
        if (length.toMinutes() < GroupEventCreateRequest.MIN_MINUTES
                || length.toMinutes() > GroupEventCreateRequest.MAX_MINUTES || !start.isAfter(Instant.now())) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }

        Set<Long> inviteeIds = new LinkedHashSet<>(request.inviteeIds());
        if (!new HashSet<>(groupAccessApi.memberIds(groupId)).containsAll(inviteeIds)) {
            throw invalid("inviteeIds", "Every invitee must be an active member of the group");
        }
        Map<Long, Status> expected = expectedStatuses(request.expectedAvailability(), inviteeIds);

        Map<Long, Boolean> current = slotAvailability.availableMembers(inviteeIds, start, end);
        Map<Long, Status> currentStatus = new LinkedHashMap<>();
        for (Long id : inviteeIds) {
            currentStatus.put(id, Boolean.TRUE.equals(current.get(id)) ? Status.AVAILABLE : Status.UNCONFIRMED);
        }
        if (!currentStatus.equals(expected)) {
            throw conflict("AVAILABILITY_CHANGED", slot(start, end, currentStatus));
        }
        if (currentStatus.containsValue(Status.UNCONFIRMED) && !Boolean.TRUE.equals(request.confirmPartial())) {
            throw conflict("PARTIAL_NOT_CONFIRMED", slot(start, end, currentStatus));
        }

        GroupEvent event = events.saveAndFlush(new GroupEvent(groupId, callerId, title, description, url, start, end));
        List<GroupEventInvitee> rows = new ArrayList<>();
        for (Long id : inviteeIds) {
            rows.add(new GroupEventInvitee(event.getId(), id));
        }
        invitees.saveAllAndFlush(rows);
        requests.setEvent(groupId, key, event.getId());
        for (Long id : inviteeIds) {
            if (!id.equals(callerId)) {
                // TGE-07: Vietnamese like the other notifications; no raw UTC instants (the event page shows the
                // times in the account timezone).
                notificationApi.notifyEvent(id, NotificationType.GROUP_EVENT_INVITED,
                        "Bạn được mời tham gia sự kiện nhóm",
                        "Trưởng nhóm vừa mời bạn tham gia một sự kiện nhóm. Hãy mở sự kiện để xem thời gian và phản hồi.",
                        REFERENCE_TYPE, event.getId(),
                        "GROUP_EVENT_INVITED:" + event.getId());
            }
        }
        return new CreateResult(detail(event, callerId), true);
    }

    // ---------- reads ----------

    @Override
    @Transactional(readOnly = true)
    public PageResponse<GroupEventManageItem> listForGroup(Long callerId, Long groupId, int page, int size) {
        requireActiveCaller(callerId);
        groupAccessApi.requireLeader(groupId, callerId);
        Page<GroupEvent> found = events.findByGroupId(groupId,
                PageRequest.of(page, size, Sort.by(Sort.Order.desc("startAt"), Sort.Order.desc("id"))));
        Map<Long, List<GroupEventInvitee>> byEvent = invitees
                .findByEventIdIn(found.getContent().stream().map(GroupEvent::getId).toList()).stream()
                .collect(Collectors.groupingBy(GroupEventInvitee::getEventId));
        return PageResponse.from(found.map(e -> new GroupEventManageItem(e.getId(), e.getGroupId(),
                e.getOrganizerUserId(), e.getTitle(), e.getStartAt(), e.getEndAt(), e.getStatus(), e.getCreatedAt(),
                items(byEvent.getOrDefault(e.getId(), List.of())))));
    }

    @Override
    @Transactional(readOnly = true)
    public PageResponse<GroupEventInboxItem> listMine(Long callerId, Long groupId, int page, int size) {
        requireActiveCaller(callerId);
        Set<Long> groups = groupAccessApi.activeGroupIds(callerId);
        if (groupId != null) {
            // Filter before paging; a group the caller does not currently belong to yields an empty page.
            groups = groups.contains(groupId) ? Set.of(groupId) : Set.of();
        }
        if (groups.isEmpty()) {
            return new PageResponse<>(List.of(), page, size, 0, 0, true);
        }
        Page<GroupEventInvitee> rows = invitees.findInbox(callerId, groups, PageRequest.of(page, size));
        Map<Long, GroupEvent> byId = events.findByIdIn(rows.getContent().stream()
                        .map(GroupEventInvitee::getEventId).toList()).stream()
                .collect(Collectors.toMap(GroupEvent::getId, Function.identity()));
        return PageResponse.from(rows.map(i -> {
            GroupEvent e = byId.get(i.getEventId());
            return new GroupEventInboxItem(e.getId(), e.getGroupId(), e.getTitle(), e.getStartAt(), e.getEndAt(),
                    e.getStatus(), i.getResponse());
        }));
    }

    @Override
    @Transactional(readOnly = true)
    public GroupEventDetailResponse get(Long callerId, Long eventId) {
        requireActiveCaller(callerId);
        GroupEvent event = events.findById(eventId)
                // TGE-06: a caller without access to the event's group cannot tell an existing id from a missing one.
                .filter(e -> groupAccessApi.isActiveMember(e.getGroupId(), callerId))
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        return detail(event, callerId);
    }

    // ---------- respond ----------

    @Override
    @Transactional
    public GroupEventDetailResponse respond(Long callerId, Long eventId, Decision decision) {
        requireActiveCaller(callerId);
        Long groupId = events.findGroupIdById(eventId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        groupAccessApi.requireMemberLocked(groupId, callerId);
        lockOwners(List.of(callerId));
        GroupEvent event = events.findForUpdate(eventId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        GroupEventInvitee mine = invitees.findForUpdate(eventId, callerId)
                .filter(i -> i.getResponse() != InviteeStatus.WITHDRAWN)
                .orElseThrow(() -> new AppException(ErrorCode.FORBIDDEN));
        if (event.getStatus() == GroupEventStatus.CANCELLED || !event.getEndAt().isAfter(now())) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        InviteeStatus target = decision == Decision.ACCEPT ? InviteeStatus.ACCEPTED : InviteeStatus.DECLINED;
        if (mine.getResponse() == target) {
            return detail(event, callerId);
        }
        if (target == InviteeStatus.ACCEPTED && !event.getStartAt().isAfter(now())) {
            // TGE-11 (TV1 2026-12-08): ACCEPT only before the start; DECLINE stays possible until the end.
            throw conflict("EVENT_STARTED", null);
        }
        if (target == InviteeStatus.ACCEPTED) {
            CalendarApi calendarApi = calendarApiProvider.getIfAvailable();
            if (calendarApi == null) {
                throw new AppException(ErrorCode.NOT_IMPLEMENTED);
            }
            // Busy time is read under the invitee's owner lock, like Confirm: fixed events, committed sessions and
            // the invitee's other accepted events. This event is not accepted yet, so it does not block itself.
            if (!calendarApi.busyIntervals(callerId, event.getStartAt(), event.getEndAt()).isEmpty()) {
                throw conflict("BUSY_CONFLICT", null);
            }
        }
        Instant now = now();
        mine.respond(target, now);
        invitees.saveAndFlush(mine);
        groupAccessApi.activeLeaderId(groupId).filter(leader -> !leader.equals(callerId)).ifPresent(leader ->
                notificationApi.notifyEvent(leader, NotificationType.GROUP_EVENT_RESPONDED,
                        "Có phản hồi sự kiện nhóm",
                        "Một thành viên đã " + (target == InviteeStatus.ACCEPTED ? "chấp nhận" : "từ chối")
                                + " lời mời tham gia sự kiện nhóm.", REFERENCE_TYPE, eventId,
                        "GROUP_EVENT_RESPONDED:" + eventId + ":" + callerId + ":" + target + ":"
                                + now.toEpochMilli()));
        return detail(event, callerId);
    }

    // ---------- cancel ----------

    @Override
    @Transactional
    public GroupEventDetailResponse cancel(Long callerId, Long eventId) {
        requireActiveCaller(callerId);
        Long groupId = events.findGroupIdById(eventId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        // The invited set never changes after create, so it is read before the locks to know whose time is released.
        List<Long> invited = invitees.findUserIdsByEventId(eventId);
        groupAccessApi.lockGroupsShared(List.of(groupId));
        groupAccessApi.requireLeader(groupId, callerId);
        lockOwners(invited);
        GroupEvent event = events.findForUpdate(eventId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        List<GroupEventInvitee> rows = invitees.findAllForUpdate(eventId);
        if (event.getStatus() == GroupEventStatus.CANCELLED) {
            return detail(event, callerId);
        }
        if (!event.getEndAt().isAfter(now())) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        event.cancel(now());
        events.saveAndFlush(event);
        for (GroupEventInvitee row : rows) {
            boolean live = row.getResponse() == InviteeStatus.PENDING || row.getResponse() == InviteeStatus.ACCEPTED;
            if (live && !row.getUserId().equals(callerId)) {
                notificationApi.notifyEvent(row.getUserId(), NotificationType.GROUP_EVENT_CANCELLED,
                        "Sự kiện nhóm đã bị hủy", "Một sự kiện nhóm bạn được mời đã bị trưởng nhóm hủy.",
                        REFERENCE_TYPE, eventId, "GROUP_EVENT_CANCELLED:" + eventId);
            }
        }
        return detail(event, callerId);
    }

    // ---------- GroupEventApi ----------

    @Override
    @Transactional(readOnly = true)
    public List<TimeRange> reservedIntervals(Long userId, Instant start, Instant end) {
        return reserved(userId, start, end).stream().map(e -> new TimeRange(e.getStartAt(), e.getEndAt())).toList();
    }

    @Override
    @Transactional(readOnly = true)
    public List<ReservedEvent> reservedEvents(Long userId, Instant start, Instant end) {
        return reserved(userId, start, end).stream()
                .map(e -> new ReservedEvent(e.getId(), e.getGroupId(), e.getTitle(), e.getStartAt(), e.getEndAt()))
                .toList();
    }

    private List<GroupEvent> reserved(Long userId, Instant start, Instant end) {
        if (userId == null || start == null || end == null || !start.isBefore(end)) {
            return List.of();
        }
        Set<Long> groups = groupAccessApi.activeGroupIds(userId);
        if (groups.isEmpty()) {
            return List.of();
        }
        return events.findReserved(userId, start, end).stream().filter(e -> groups.contains(e.getGroupId())).toList();
    }

    // ---------- membership end ----------

    /**
     * The member's PENDING and ACCEPTED invitations to events of the group that are still ahead become WITHDRAWN
     * (their time is released); past and cancelled events are kept. The group is locked FOR UPDATE by the caller,
     * which excludes every event command (they all take the group FOR SHARE first), so no further lock is needed.
     * When the last member leaves ({@code leaderAfterUserId == null}, audit TGE-03) the group's events that have not
     * ended are also cancelled, without notifications (nobody is left to notify).
     */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void onMembershipEnding(Long groupId, Long userId, Kind kind, Long actorUserId, Long leaderAfterUserId) {
        Instant now = now();
        for (GroupEventInvitee row : invitees.findWithdrawable(groupId, userId, now)) {
            row.withdraw();
            invitees.save(row);
        }
        invitees.flush();
        if (leaderAfterUserId == null) {
            // TGE-03: the last member left, so nobody can manage or attend the group's events any more.
            for (GroupEvent event : events.findOpenForUpdate(groupId, now)) {
                event.cancel(now);
                events.save(event);
            }
            events.flush();
        }
    }

    // ---------- helpers ----------

    /** The caller's view of an event, after the access check. */
    private GroupEventDetailResponse detail(GroupEvent event, Long viewerId) {
        groupAccessApi.requireMember(event.getGroupId(), viewerId);
        boolean canManage = groupAccessApi.activeLeaderId(event.getGroupId()).filter(viewerId::equals).isPresent();
        GroupEventInvitee mine = invitees.findByEventIdAndUserId(event.getId(), viewerId).orElse(null);
        boolean invited = mine != null && mine.getResponse() != InviteeStatus.WITHDRAWN;
        boolean organizer = event.getOrganizerUserId().equals(viewerId);
        if (!canManage && !invited && !organizer) {
            throw new AppException(ErrorCode.FORBIDDEN);
        }
        boolean contentVisible = organizer || invited;
        List<InviteeItem> all = canManage ? items(invitees.findByEventIdOrderByUserIdAsc(event.getId())) : null;
        return new GroupEventDetailResponse(event.getId(), event.getGroupId(), event.getOrganizerUserId(),
                event.getTitle(), contentVisible ? event.getDescription() : null,
                contentVisible ? event.getUrl() : null, contentVisible, canManage, event.getStartAt(),
                event.getEndAt(), event.getStatus(), event.getCancelledAt(),
                mine == null ? null : mine.getResponse(), all);
    }

    private static List<InviteeItem> items(List<GroupEventInvitee> rows) {
        return rows.stream().sorted(Comparator.comparing(GroupEventInvitee::getUserId))
                .map(i -> new InviteeItem(i.getUserId(), i.getResponse(), i.getRespondedAt())).toList();
    }

    private void requireActiveCaller(Long callerId) {
        userApi.findById(callerId).filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
    }

    private void lockOwners(Collection<Long> ownerIds) {
        ScheduleApi scheduleApi = scheduleApiProvider.getIfAvailable();
        if (scheduleApi != null) {
            scheduleApi.lockOwnersForSourceWrite(ownerIds);
        }
    }

    private static Instant now() {
        return Instant.now().truncatedTo(ChronoUnit.MILLIS);
    }

    private static String blankToNull(String value) {
        if (value == null) {
            return null;
        }
        String stripped = value.strip();
        return stripped.isEmpty() ? null : stripped;
    }

    /** Title, plain-text description and the optional absolute http(s) URL (same rules as task reference links). */
    private static void validateContent(String title, String description, String url) {
        Map<String, String> errors = new LinkedHashMap<>();
        if (title.isEmpty()) {
            errors.put("title", "must not be blank");
        } else if (title.codePointCount(0, title.length()) > GroupEventCreateRequest.TITLE_MAX
                || hasControl(title, false)) {
            errors.put("title", "must be at most " + GroupEventCreateRequest.TITLE_MAX
                    + " characters without control characters");
        }
        if (description != null && (description.codePointCount(0, description.length())
                > GroupEventCreateRequest.DESCRIPTION_MAX || hasControl(description, true))) {
            errors.put("description", "must be plain text of at most " + GroupEventCreateRequest.DESCRIPTION_MAX
                    + " characters");
        }
        if (url != null) {
            String problem = TaskContentNormalizer.urlProblem(url);
            if (problem != null) {
                errors.put("url", problem);
            }
        }
        if (!errors.isEmpty()) {
            throw new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(), errors);
        }
    }

    private static boolean hasControl(String text, boolean allowLineBreaks) {
        return text.codePoints().anyMatch(cp -> Character.isISOControl(cp)
                && !(allowLineBreaks && (cp == '\n' || cp == '\r' || cp == '\t')));
    }

    private static Map<Long, Status> expectedStatuses(List<ExpectedParticipant> list, Set<Long> inviteeIds) {
        Map<Long, Status> expected = new LinkedHashMap<>();
        for (ExpectedParticipant p : list) {
            if (expected.put(p.userId(), p.status()) != null) {
                throw invalid("expectedAvailability", "Each invitee may appear only once");
            }
        }
        if (!expected.keySet().equals(inviteeIds)) {
            throw invalid("expectedAvailability", "Must list exactly the invitees");
        }
        Map<Long, Status> ordered = new LinkedHashMap<>();
        inviteeIds.forEach(id -> ordered.put(id, expected.get(id)));
        return ordered;
    }

    private static AppException invalid(String field, String message) {
        return new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(),
                Map.of(field, message));
    }

    private static GroupEventConflictData.Slot slot(Instant start, Instant end, Map<Long, Status> statuses) {
        List<ParticipantStatus> participants = statuses.entrySet().stream()
                .map(e -> new ParticipantStatus(e.getKey(), e.getValue())).toList();
        int available = (int) statuses.values().stream().filter(s -> s == Status.AVAILABLE).count();
        return new GroupEventConflictData.Slot(start, end, available, participants);
    }

    private static AppException conflict(String reason, GroupEventConflictData.Slot slot) {
        return new AppException(ErrorCode.DATA_CONFLICT, ErrorCode.DATA_CONFLICT.getMessage(),
                new GroupEventConflictData(reason, slot));
    }

    /** SHA-256 of the request without its key, with invitees and expected entries in id order. */
    private static String requestHash(GroupEventCreateRequest r) {
        StringBuilder canonical = new StringBuilder();
        canonical.append(r.title() == null ? "" : r.title().strip()).append('\u0000')
                .append(blankToNull(r.description()) == null ? "" : blankToNull(r.description())).append('\u0000')
                .append(blankToNull(r.url()) == null ? "" : blankToNull(r.url())).append('\u0000')
                .append(r.startAt()).append('\u0000').append(r.endAt()).append('\u0000')
                .append(new TreeSet<>(r.inviteeIds())).append('\u0000');
        new TreeSet<>(r.expectedAvailability().stream().map(p -> p.userId() + ":" + p.status())
                .collect(Collectors.toSet())).forEach(s -> canonical.append(s).append(','));
        canonical.append('\u0000').append(Boolean.TRUE.equals(r.confirmPartial()));
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(canonical.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
