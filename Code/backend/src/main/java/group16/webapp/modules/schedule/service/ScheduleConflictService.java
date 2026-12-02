package group16.webapp.modules.schedule.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.modules.schedule.api.ConflictCause;
import group16.webapp.modules.schedule.api.ConflictStatus;
import group16.webapp.modules.schedule.api.ScheduleApi.ActiveConflict;
import group16.webapp.modules.schedule.domain.ScheduleConflict;
import group16.webapp.modules.schedule.domain.ScheduleSession;
import group16.webapp.modules.schedule.dto.ScheduleConflictResponse;
import group16.webapp.modules.schedule.repository.ScheduleConflictRepository;
import group16.webapp.modules.schedule.repository.ScheduleSessionRepository;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskSummary;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Lifecycle of the owner-scoped schedule conflicts (WP-5). A conflict is ACTIVE while a CONFIRMED session violates a
 * constraint for one reason; it is RESOLVED when a revalidation no longer finds the violation or the session ended
 * (cancelled, completed, past). Active occurrences are deduplicated; a recurrence after resolution is a new row.
 * One notification per revalidation that creates at least one new occurrence; repeating the same validation emits
 * nothing, and reading a notification never touches a conflict.
 */
@Service
public class ScheduleConflictService {

    /** A violation found by a revalidation. */
    public record Violation(Long sessionId, Long assignmentId, Long taskId, String reasonCode) {
        record Key(Long sessionId, String reasonCode) {
        }

        Key key() {
            return new Key(sessionId, reasonCode);
        }
    }

    private static final String REFERENCE_TYPE = "SCHEDULE_CONFLICT";

    private final ScheduleConflictRepository repository;
    private final ScheduleSessionRepository sessionRepository;
    private final ObjectProvider<TaskApi> taskApiProvider;
    private final ObjectProvider<NotificationApi> notificationApiProvider;

    public ScheduleConflictService(ScheduleConflictRepository repository,
                                   ScheduleSessionRepository sessionRepository,
                                   ObjectProvider<TaskApi> taskApiProvider,
                                   ObjectProvider<NotificationApi> notificationApiProvider) {
        this.repository = repository;
        this.sessionRepository = sessionRepository;
        this.taskApiProvider = taskApiProvider;
        this.notificationApiProvider = notificationApiProvider;
    }

    /**
     * Brings the owner's ACTIVE conflicts in line with {@code current}: every ACTIVE row whose violation is not in
     * the list is resolved, every violation without an ACTIVE row gets one. The caller holds the owner lock, so no
     * concurrent revalidation of this owner runs. Returns the number of new occurrences.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public int reconcile(Long ownerUserId, ConflictCause cause, Collection<Violation> current, Instant now) {
        Map<Violation.Key, Violation> wanted = new HashMap<>();
        for (Violation v : current) {
            wanted.putIfAbsent(v.key(), v);
        }
        Set<Violation.Key> alreadyActive = new HashSet<>();
        for (ScheduleConflict active : repository.findByOwnerUserIdAndStatus(ownerUserId, ConflictStatus.ACTIVE)) {
            Violation.Key key = new Violation.Key(active.getSessionId(), active.getReasonCode());
            if (wanted.containsKey(key)) {
                alreadyActive.add(key);
            } else {
                active.resolve(now);
                repository.save(active);
            }
        }
        List<Violation> fresh = new ArrayList<>();
        for (Violation v : wanted.values()) {
            if (!alreadyActive.contains(v.key())) {
                fresh.add(v);
            }
        }
        fresh.sort((a, b) -> {
            int bySession = a.sessionId().compareTo(b.sessionId());
            return bySession != 0 ? bySession : a.reasonCode().compareTo(b.reasonCode());
        });
        Long firstNewId = null;
        for (Violation v : fresh) {
            ScheduleConflict created = repository.save(new ScheduleConflict(
                    ownerUserId, v.sessionId(), v.assignmentId(), v.taskId(), v.reasonCode(), cause, now));
            if (firstNewId == null) {
                firstNewId = created.getId();
            }
        }
        repository.flush();
        if (firstNewId != null) {
            NotificationApi notifications = notificationApiProvider.getIfAvailable();
            if (notifications != null) {
                // At most one per revalidation that created an occurrence, keyed by its first new occurrence: a
                // retried delivery is a no-op, and a recurrence after resolution has a new id, so it notifies again.
                notifications.notifyEvent(ownerUserId, NotificationType.SCHEDULE_CONFLICT,
                        "Lịch của bạn có xung đột",
                        "Một thay đổi vừa làm một hoặc nhiều phiên lịch đã chốt không còn hợp lệ. "
                                + "Hãy mở lịch để xem và xử lý.",
                        REFERENCE_TYPE, firstNewId, "SCHEDULE_CONFLICT:" + REFERENCE_TYPE + ":" + firstNewId);
            }
        }
        return fresh.size();
    }

    /** Resolves the ACTIVE conflicts of sessions that were cancelled or completed (the session no longer counts). */
    @Transactional(propagation = Propagation.MANDATORY)
    public void resolveForSessions(Collection<Long> sessionIds, Instant now) {
        if (sessionIds == null || sessionIds.isEmpty()) {
            return;
        }
        for (ScheduleConflict c : repository.findBySessionIdInAndStatus(sessionIds, ConflictStatus.ACTIVE)) {
            c.resolve(now);
            repository.save(c);
        }
        repository.flush();
    }

    /** Owner only: another user's conflict, or a missing one, is 404. */
    @Transactional(readOnly = true)
    public ScheduleConflictResponse get(Long userId, Long conflictId) {
        ScheduleConflict c = repository.findByIdAndOwnerUserId(conflictId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        ScheduleSession session = sessionRepository.findById(c.getSessionId()).orElse(null);
        TaskApi taskApi = taskApiProvider.getIfAvailable();
        String title = null;
        if (taskApi != null) {
            title = taskApi.summaries(List.of(c.getTaskId())).stream().findFirst().map(TaskSummary::title).orElse(null);
        }
        return new ScheduleConflictResponse(c.getId(), c.getStatus(), c.getReasonCode(), c.getCause(),
                c.getSessionId(), c.getTaskId(), title,
                session == null ? null : session.getStartAt(),
                session == null ? null : session.getEndAt(),
                session == null ? null : session.getStatus(),
                c.getDetectedAt(), c.getResolvedAt());
    }

    /** The caller's ACTIVE conflicts of the given sessions (Calendar). */
    @Transactional(readOnly = true)
    public List<ActiveConflict> activeFor(Long userId, Collection<Long> sessionIds) {
        if (sessionIds == null || sessionIds.isEmpty()) {
            return List.of();
        }
        return repository.findByOwnerUserIdAndStatusAndSessionIdIn(userId, ConflictStatus.ACTIVE, sessionIds).stream()
                .map(c -> new ActiveConflict(c.getId(), c.getSessionId(), c.getTaskId(), c.getReasonCode(),
                        c.getCause().name(), c.getDetectedAt()))
                .toList();
    }
}
