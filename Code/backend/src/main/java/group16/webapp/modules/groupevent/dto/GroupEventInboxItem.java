package group16.webapp.modules.groupevent.dto;

import group16.webapp.modules.groupevent.api.GroupEventStatus;
import group16.webapp.modules.groupevent.api.InviteeStatus;

import java.time.Instant;

/** An invitation of the caller (withdrawn ones are not listed). No {@code description}, no {@code url}. */
public record GroupEventInboxItem(
        Long id,
        Long groupId,
        String title,
        Instant startAt,
        Instant endAt,
        GroupEventStatus status,
        InviteeStatus myResponse
) {
}
