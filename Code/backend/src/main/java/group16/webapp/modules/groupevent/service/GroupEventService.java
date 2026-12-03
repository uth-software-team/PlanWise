package group16.webapp.modules.groupevent.service;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.modules.groupevent.dto.GroupEventCreateRequest;
import group16.webapp.modules.groupevent.dto.GroupEventDetailResponse;
import group16.webapp.modules.groupevent.dto.GroupEventInboxItem;
import group16.webapp.modules.groupevent.dto.GroupEventManageItem;
import group16.webapp.modules.groupevent.dto.GroupEventRespondRequest.Decision;

/**
 * Shared group events. Authority is the current group leadership checked on every request; the stored organizer is
 * history. Lock order of every command: group row (SHARE) first, then the owner schedule locks of the affected
 * invitees in user id order, then the event row, then the invitee rows (user id order).
 */
public interface GroupEventService {

    /** Result of a create: {@code created} is false when the key had already created this event (replay). */
    record CreateResult(GroupEventDetailResponse event, boolean created) {
    }

    /**
     * Current LEADER only. After the authority check, a committed replay of the same idempotency key is answered
     * before any roster, availability or time validation (same request: the original event; different request: 409
     * {@code IDEMPOTENCY_KEY_REUSED}). Otherwise the invitees, the slot and the reviewed availability are validated
     * and the event is created with every invitee PENDING; nothing is created on any failure.
     */
    CreateResult create(Long callerId, Long groupId, GroupEventCreateRequest request);

    /** Current LEADER only: the group's events, newest first. */
    PageResponse<GroupEventManageItem> listForGroup(Long callerId, Long groupId, int page, int size);

    /** The caller's own invitations that are not withdrawn, newest first; {@code groupId} (optional) limits them to one group they still belong to. */
    PageResponse<GroupEventInboxItem> listMine(Long callerId, Long groupId, int page, int size);

    /** The current LEADER, the original organizer or an invitee, each with group access; others get 403. */
    GroupEventDetailResponse get(Long callerId, Long eventId);

    /** An invitee with group access answers; ACCEPT rechecks conflicts under the owner lock. Idempotent. */
    GroupEventDetailResponse respond(Long callerId, Long eventId, Decision decision);

    /** Current LEADER only; releases every reservation. Idempotent. */
    GroupEventDetailResponse cancel(Long callerId, Long eventId);
}
