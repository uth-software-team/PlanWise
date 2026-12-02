package group16.webapp.modules.groupevent.dto;

import group16.webapp.modules.groupevent.api.GroupEventStatus;
import group16.webapp.modules.groupevent.api.InviteeStatus;

import java.time.Instant;
import java.util.List;

/**
 * One event as the caller may see it. {@code description} and {@code url} are present only when
 * {@code contentVisible} (the original organizer, or an invitee with group access); a current Leader who is neither
 * sees null. {@code invitees} (every response) is present only when {@code canManage} (the current Leader); an
 * invitee sees only {@code myResponse}.
 */
public record GroupEventDetailResponse(
        Long id,
        Long groupId,
        Long organizerUserId,
        String title,
        String description,
        String url,
        boolean contentVisible,
        boolean canManage,
        Instant startAt,
        Instant endAt,
        GroupEventStatus status,
        Instant cancelledAt,
        InviteeStatus myResponse,
        List<InviteeItem> invitees
) {

    public record InviteeItem(Long userId, InviteeStatus response, Instant respondedAt) {
    }
}
