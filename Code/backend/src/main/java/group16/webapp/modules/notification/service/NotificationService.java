package group16.webapp.modules.notification.service;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.notification.dto.NotificationResponse;
import group16.webapp.modules.notification.dto.UnreadNotificationCountResponse;
import group16.webapp.modules.notification.repository.NotificationRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;

/** Recipient-scoped reads and read-state changes; every query is filtered by the caller's user id. */
@Service
public class NotificationService {

    private static final Sort NEWEST_FIRST = Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id"));

    private final NotificationRepository repository;

    public NotificationService(NotificationRepository repository) {
        this.repository = repository;
    }

    @Transactional(readOnly = true)
    public PageResponse<NotificationResponse> list(Long userId, int page, int size) {
        return PageResponse.from(repository.findByUserId(userId, PageRequest.of(page, size, NEWEST_FIRST))
                .map(NotificationResponse::from));
    }

    @Transactional(readOnly = true)
    public UnreadNotificationCountResponse unreadCount(Long userId) {
        return new UnreadNotificationCountResponse(repository.countByUserIdAndReadFalse(userId));
    }

    /** Idempotent: an already read notification keeps its readAt. Missing and foreign ids are the same 404. */
    @Transactional
    public void markRead(Long userId, Long id) {
        if (repository.markRead(id, userId, Instant.now()) == 0 && !repository.existsByIdAndUserId(id, userId)) {
            throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
        }
    }

    @Transactional
    public void markAllRead(Long userId) {
        repository.markAllRead(userId, Instant.now());
    }
}
