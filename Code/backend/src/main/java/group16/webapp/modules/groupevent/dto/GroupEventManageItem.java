package group16.webapp.modules.groupevent.dto;

import group16.webapp.modules.groupevent.api.GroupEventStatus;
import group16.webapp.modules.groupevent.dto.GroupEventDetailResponse.InviteeItem;

import java.time.Instant;
import java.util.List;

/**
 * An entry of the current Leader's management list. Exactly these fields: no {@code description} and no
 * {@code url} (open the detail for that; the Leader sees them only as the original organizer or an invitee).
 */
public record GroupEventManageItem(
        Long id,
        Long groupId,
        Long organizerUserId,
        String title,
        Instant startAt,
        Instant endAt,
        GroupEventStatus status,
        Instant createdAt,
        List<InviteeItem> invitees
) {
}
