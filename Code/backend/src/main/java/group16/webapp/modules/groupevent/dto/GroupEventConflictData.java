package group16.webapp.modules.groupevent.dto;

import group16.webapp.modules.group.dto.CommonTimesResponse.ParticipantStatus;

import java.time.Instant;
import java.util.List;

/**
 * The {@code data} of a 409 {@code DATA_CONFLICT} on create: why the request was not sent and the current public
 * result of the slot for the Leader to review again. {@code reason} is AVAILABILITY_CHANGED,
 * PARTIAL_NOT_CONFIRMED or IDEMPOTENCY_KEY_REUSED (no slot then). Only public statuses, never a private reason.
 */
public record GroupEventConflictData(String reason, Slot slot) {

    public record Slot(Instant startAt, Instant endAt, int availableCount, List<ParticipantStatus> participants) {
    }
}
