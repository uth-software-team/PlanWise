package group16.webapp.modules.notification.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.notification.dto.NotificationResponse;
import group16.webapp.modules.notification.dto.UnreadNotificationCountResponse;
import group16.webapp.modules.notification.service.NotificationService;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** In-app notifications (WP-1, BR-13). The recipient is always the authenticated user. */
@RestController
@RequestMapping("/v1/notifications")
public class NotificationController {

    private final NotificationService notificationService;

    public NotificationController(NotificationService notificationService) {
        this.notificationService = notificationService;
    }

    /** The caller's notifications, newest first. */
    @GetMapping
    public ApiResponse<PageResponse<NotificationResponse>> listNotifications(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(notificationService.list(userId, page, size));
    }

    @GetMapping("/unread-count")
    public ApiResponse<UnreadNotificationCountResponse> unreadCount() {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(notificationService.unreadCount(userId));
    }

    /** 204 also when already read; 404 for a missing or foreign id. */
    @PatchMapping("/{id}/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void markRead(@PathVariable Long id) {
        Long userId = SecurityUtils.requireCurrentUserId();
        notificationService.markRead(userId, id);
    }

    @PatchMapping("/read-all")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void markAllRead() {
        Long userId = SecurityUtils.requireCurrentUserId();
        notificationService.markAllRead(userId);
    }
}
