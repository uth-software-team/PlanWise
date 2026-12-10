package group16.webapp.modules.groupevent.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.groupevent.dto.GroupEventCreateRequest;
import group16.webapp.modules.groupevent.dto.GroupEventDetailResponse;
import group16.webapp.modules.groupevent.dto.GroupEventInboxItem;
import group16.webapp.modules.groupevent.dto.GroupEventManageItem;
import group16.webapp.modules.groupevent.dto.GroupEventRespondRequest;
import group16.webapp.modules.groupevent.service.GroupEventService;
import group16.webapp.modules.groupevent.service.GroupEventService.CreateResult;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Shared group events. Errors: 401 inactive caller, 403 not permitted (not the current LEADER, not invited, no group
 * access), 404 missing group or event, 400 {@code INVALID_INPUT} / {@code INVALID_TIME_RANGE}, 409
 * {@code DATA_CONFLICT} (create: data.reason AVAILABILITY_CHANGED, PARTIAL_NOT_CONFIRMED, IDEMPOTENCY_KEY_REUSED;
 * respond: BUSY_CONFLICT, EVENT_STARTED or the event is cancelled or over).
 */
@RestController
@RequestMapping("/v1")
public class GroupEventController {

    private final GroupEventService service;

    public GroupEventController(GroupEventService service) {
        this.service = service;
    }

    @Operation(description = "Current LEADER only. Creates an event from a reviewed slot with every invitee PENDING "
            + "(201), or returns the original event for a committed replay of the same idempotencyKey and request "
            + "(200). The replay is answered right after the leadership check, before any roster, availability or "
            + "time validation. 409 DATA_CONFLICT with data.reason AVAILABILITY_CHANGED or PARTIAL_NOT_CONFIRMED "
            + "(data.slot is the current public result to review again; nothing is created and the key is not used) "
            + "or IDEMPOTENCY_KEY_REUSED (same key, different request).")
    @PostMapping("/groups/{groupId}/events")
    public ResponseEntity<ApiResponse<GroupEventDetailResponse>> create(
            @PathVariable Long groupId, @Valid @RequestBody GroupEventCreateRequest request) {
        CreateResult result = service.create(SecurityUtils.requireCurrentUserId(), groupId, request);
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .body(ApiResponse.ok(result.event()));
    }

    @Operation(description = "Current LEADER only. The group's events, newest first, with every invitee's response. "
            + "Fields: id, groupId, organizerUserId, title, startAt, endAt, status, createdAt, invitees. Never "
            + "description or url.")
    @GetMapping("/groups/{groupId}/events")
    public ApiResponse<PageResponse<GroupEventManageItem>> listForGroup(
            @PathVariable Long groupId,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ApiResponse.ok(service.listForGroup(SecurityUtils.requireCurrentUserId(), groupId, page, size));
    }

    @Operation(description = "The caller's own invitations (not withdrawn) to events of groups they still belong to, "
            + "newest first. Optional groupId limits them to one group the caller still belongs to (otherwise an empty "
            + "page). No description and no url.")
    @GetMapping("/group-events")
    public ApiResponse<PageResponse<GroupEventInboxItem>> listMine(
            @RequestParam(required = false) Long groupId,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ApiResponse.ok(service.listMine(SecurityUtils.requireCurrentUserId(), groupId, page, size));
    }

    @Operation(description = "The current LEADER (title, time, status and every response), the original organizer or "
            + "an invitee with group access (description and url, contentVisible=true; an invitee also sees their "
            + "own response). Another member of the group or a withdrawn invitee: 403. A caller who is not an ACTIVE "
            + "member of the event's group (former member, outsider) gets 404, like an unknown id.")
    @GetMapping("/group-events/{eventId}")
    public ApiResponse<GroupEventDetailResponse> get(@PathVariable Long eventId) {
        return ApiResponse.ok(service.get(SecurityUtils.requireCurrentUserId(), eventId));
    }

    @Operation(description = "An invitee with group access accepts or declines. Repeating the same decision changes "
            + "nothing. ACCEPT is possible only before startAt: afterwards 409 DATA_CONFLICT (data.reason "
            + "EVENT_STARTED); DECLINE stays possible until endAt. ACCEPT rechecks conflicts under the owner lock: "
            + "409 DATA_CONFLICT (data.reason BUSY_CONFLICT) when fixed events, committed sessions or another accepted "
            + "event overlap. 409 when the event is cancelled or over. 403 when not invited, withdrawn or no longer in the group.")
    @PostMapping("/group-events/{eventId}/respond")
    public ApiResponse<GroupEventDetailResponse> respond(@PathVariable Long eventId,
                                                         @Valid @RequestBody GroupEventRespondRequest request) {
        return ApiResponse.ok(service.respond(SecurityUtils.requireCurrentUserId(), eventId, request.decision()));
    }

    @Operation(description = "Current LEADER of the event's group only (also after a leadership transfer). Cancels "
            + "the event and releases every reservation. Idempotent; 409 when the event is already over.")
    @PostMapping("/group-events/{eventId}/cancel")
    public ApiResponse<GroupEventDetailResponse> cancel(@PathVariable Long eventId) {
        return ApiResponse.ok(service.cancel(SecurityUtils.requireCurrentUserId(), eventId));
    }
}
