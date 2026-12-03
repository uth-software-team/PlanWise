package group16.webapp.modules.schedule.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.schedule.dto.AlternativesRequest;
import group16.webapp.modules.schedule.dto.AlternativesResponse;
import group16.webapp.modules.schedule.dto.ConfirmPreviewResponse;
import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.schedule.service.AlternativeSlotService;
import group16.webapp.modules.schedule.dto.ManualSessionRequest;
import group16.webapp.modules.schedule.dto.ManualSessionResponse;
import group16.webapp.modules.schedule.dto.ManualTaskSessionRequest;
import group16.webapp.modules.schedule.dto.SessionMoveRequest;
import group16.webapp.modules.schedule.service.ManualScheduleService;
import org.springframework.web.bind.annotation.PatchMapping;
import group16.webapp.modules.schedule.dto.GenerateScheduleRequest;
import group16.webapp.modules.schedule.dto.ProposalBatchResponse;
import group16.webapp.modules.schedule.dto.SessionCompleteRequest;
import group16.webapp.modules.schedule.dto.SessionEditRequest;
import group16.webapp.modules.schedule.dto.ScheduleConflictResponse;
import group16.webapp.modules.schedule.service.ScheduleConflictService;
import group16.webapp.modules.schedule.service.ScheduleService;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;

/**
 * UC-01 / UC-04 smart scheduling (CG-07): SC-05a (generate), SC-06 (get, discard, edit and delete sessions)
 * and SC-07 (confirm).
 */
@RestController
@RequestMapping("/v1/schedules")
public class ScheduleController {

    private final ScheduleService scheduleService;
    private final ScheduleConflictService conflictService;
    private final ManualScheduleService manualService;
    private final AlternativeSlotService alternativeService;

    public ScheduleController(ScheduleService scheduleService, ScheduleConflictService conflictService,
                              ManualScheduleService manualService, AlternativeSlotService alternativeService) {
        this.alternativeService = alternativeService;
        this.scheduleService = scheduleService;
        this.conflictService = conflictService;
        this.manualService = manualService;
    }

    /**
     * E1: places an existing, eligible task at the exact time the caller chose and returns the saved session with
     * advisory {@code warnings} (SESSION_OVERLAP, FIXED_EVENT_OVERLAP, OUTSIDE_AVAILABILITY, DEADLINE_EXCEEDED,
     * DURATION_EXCEEDED). 400 INVALID_TIME_RANGE for an unordered, past or multi-day range; 404 for a task that is not
     * the caller's; 409 DATA_CONFLICT for a task that cannot be scheduled.
     */
    @PostMapping("/sessions")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<ManualSessionResponse> placeSession(@Valid @RequestBody ManualSessionRequest request) {
        requireOrderedRange(request.startAt(), request.endAt());
        return ApiResponse.ok(manualService.place(SecurityUtils.requireCurrentUserId(), request));
    }

    /** E1: creates a personal task and its first manual session in one transaction (both or neither). */
    @PostMapping("/manual-tasks")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<ManualSessionResponse> createTaskWithSession(
            @Valid @RequestBody ManualTaskSessionRequest request) {
        requireOrderedRange(request.startAt(), request.endAt());
        return ApiResponse.ok(manualService.createTaskWithSession(SecurityUtils.requireCurrentUserId(), request));
    }

    /**
     * E1: moves or resizes one CONFIRMED session that has not started ({@code version} = session version). Saved as
     * sent with advisory warnings; the session keeps its task, assignment provenance and becomes manual intent.
     */
    @PatchMapping("/sessions/{id}")
    public ApiResponse<ManualSessionResponse> moveSession(
            @PathVariable Long id, @Valid @RequestBody SessionMoveRequest request) {
        requireOrderedRange(request.startAt(), request.endAt());
        return ApiResponse.ok(manualService.move(SecurityUtils.requireCurrentUserId(), id, request));
    }

    /**
     * WP-5: one conflict occurrence of the caller, ACTIVE or RESOLVED (the target of a SCHEDULE_CONFLICT notification).
     * A RESOLVED conflict stays readable after its session left the Calendar. 404 for a missing conflict and for
     * another user's conflict (no 403: its existence is not revealed).
     */
    @GetMapping("/conflicts/{id}")
    public ApiResponse<ScheduleConflictResponse> getConflict(@PathVariable Long id) {
        return ApiResponse.ok(conflictService.get(SecurityUtils.requireCurrentUserId(), id));
    }

    /**
     * Creates the caller's new PROPOSED batch (replacing any previous PROPOSED batch) and returns it with the
     * unscheduled tasks. 200 even when {@code unscheduledTasks} is not empty; 400 NO_AVAILABILITY_RULE without rules;
     * 400 INVALID_TIME_RANGE for an empty, reversed or longer than 366 days window (checked first).
     */
    @Operation(description = "Half-open window [windowStart, windowEnd). Requires windowStart < windowEnd and "
            + "windowEnd - windowStart <= 366 days; otherwise 400 INVALID_TIME_RANGE.")
    @PostMapping("/generate")
    public ApiResponse<ProposalBatchResponse> generate(@Valid @RequestBody GenerateScheduleRequest request) {
        requireOrderedRange(request.windowStart(), request.windowEnd());
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(scheduleService.generateProposal(userId, request));
    }

    /** One of the caller's batches. */
    @GetMapping("/proposals/{proposalId}")
    public ApiResponse<ProposalBatchResponse> getProposal(@PathVariable Long proposalId) {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(scheduleService.getProposalById(userId, proposalId));
    }

    /** Discards the caller's PROPOSED batch ({@code version} = batch version); confirmed sessions are kept. */
    @DeleteMapping("/proposals/{proposalId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void discardProposal(
            @PathVariable Long proposalId,
            @RequestParam @NotNull @PositiveOrZero Integer version) {
        Long userId = SecurityUtils.requireCurrentUserId();
        scheduleService.discardProposal(userId, proposalId, version);
    }

    /** Moves one PROPOSED session of the caller; HC-01..09 are checked and the updated batch is returned. */
    @PutMapping("/sessions/{id}")
    public ApiResponse<ProposalBatchResponse> editSession(
            @PathVariable Long id, @Valid @RequestBody SessionEditRequest request) {
        requireOrderedRange(request.startAt(), request.endAt());
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(scheduleService.editSession(userId, id, request));
    }

    /** Removes one PROPOSED session of the caller ({@code version} = batch version) and returns the updated batch. */
    @DeleteMapping("/sessions/{id}")
    public ApiResponse<ProposalBatchResponse> deleteSession(
            @PathVariable Long id,
            @RequestParam @NotNull @PositiveOrZero Integer version) {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(scheduleService.deleteSession(userId, id, version));
    }

    /**
     * E2: the nearest valid times for a task and a duration (read-only). Empty {@code alternatives} comes with a
     * {@code noSlotReason}.
     */
    @PostMapping("/alternatives")
    public ApiResponse<AlternativesResponse> alternatives(@Valid @RequestBody AlternativesRequest request) {
        return ApiResponse.ok(alternativeService.find(SecurityUtils.requireCurrentUserId(), request));
    }

    /**
     * E2: what a Confirm of the same body would do (chosen sessions, old time to new time for replacements, left-out
     * sessions, violated constraints) without locking or writing anything.
     */
    @PostMapping("/{proposalId}/confirm-preview")
    public ApiResponse<ConfirmPreviewResponse> confirmPreview(
            @PathVariable Long proposalId, @Valid @RequestBody ConfirmRequest request) {
        return ApiResponse.ok(scheduleService.previewConfirm(SecurityUtils.requireCurrentUserId(), proposalId, request));
    }

    /**
     * Confirms the caller's PROPOSED batch in one transaction: any violated constraint is 409
     * CONSTRAINT_VIOLATION with {@code conflicts[]} and the whole batch is rolled back. Without {@code sessionIds}
     * the whole batch is confirmed (legacy); with it only the chosen sessions are (an empty list is 400) and the rest
     * of the draft is cancelled with their task time left unscheduled. {@code replacements} replace named committed
     * sessions atomically with the confirm.
     */
    @PostMapping("/{proposalId}/confirm")
    public ApiResponse<ProposalBatchResponse> confirm(
            @PathVariable Long proposalId, @Valid @RequestBody ConfirmRequest request) {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(scheduleService.confirmProposal(userId, proposalId, request));
    }

    /**
     * Records the explicit completion of one CONFIRMED session of the caller at any time (before its start, in progress or after its end): {@code completedAt} is the time of the call, the planned times stay, the whole planned duration is credited once to the session's assignment and the part after the call is freed for scheduling ({@code version} =
     * session version). Separate from completing the task. 404 for a session that is not the caller's; 409
     * STALE_VERSION for an old version; 409 DATA_CONFLICT when it is not CONFIRMED or its
     * assignment cannot be shown to have been eligible when the session ended.
     */
    @PostMapping("/sessions/{id}/complete")
    public ApiResponse<ProposalBatchResponse.ProposedSession> completeSession(
            @PathVariable Long id, @Valid @RequestBody SessionCompleteRequest request) {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(scheduleService.completeSession(userId, id, request.version()));
    }

    /** Present and well-formed, but empty or reversed: half-open ranges need {@code start < end}. */
    private static void requireOrderedRange(Instant start, Instant end) {
        if (!start.isBefore(end)) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
    }
}