package group16.webapp.modules.assignment.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.assignment.api.AssignmentStatus;
import group16.webapp.modules.assignment.dto.AssignmentAcceptRequest;
import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.dto.AssignmentDestinationResponse;
import group16.webapp.modules.assignment.dto.AssignmentHistoryItemResponse;
import group16.webapp.modules.assignment.dto.AssignmentReasonRequest;
import group16.webapp.modules.assignment.dto.AssignmentReopenRequest;
import group16.webapp.modules.assignment.dto.AssignmentResponse;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.dto.AssignmentTaskSummary;
import group16.webapp.modules.assignment.dto.DeclineRequest;
import group16.webapp.modules.assignment.service.AssignmentHistoryService;
import group16.webapp.modules.assignment.service.AssignmentService;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * UC-03 task assignment (AS-01 create; AS-02 list, accept, decline, revoke; AS-03 task status by the assignee).
 * Errors: an authorized but stale transition is 409 DATA_CONFLICT (conditional update); an existing
 * PENDING/ACCEPTED assignment for the same task is 409 ASSIGNMENT_ALREADY_ACTIVE; an assignee who is not an ACTIVE
 * member with an active account is 400 INVALID_INPUT.
 */
@RestController
@RequestMapping("/v1/assignments")
public class AssignmentController {

    private final AssignmentService assignmentService;
    private final AssignmentHistoryService historyService;

    public AssignmentController(AssignmentService assignmentService, AssignmentHistoryService historyService) {
        this.assignmentService = assignmentService;
        this.historyService = historyService;
    }

    /**
     * WP-6a: the caller's own assignment history (every transition of the assignments where the caller is or was the
     * assignee), including groups the caller has left. Newest first, paged. Names are snapshots; legacy rows may
     * lack them. Never returns another user's assignment, and grants no live access to a group the caller left.
     */
    @GetMapping("/history")
    public ApiResponse<PageResponse<AssignmentHistoryItemResponse>> myHistory(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ApiResponse.ok(historyService.myHistory(SecurityUtils.requireCurrentUserId(), page, size));
    }

    /**
     * Without groupId: the caller's inbox (assignments where the caller is the assignee), only for groups where the
     * caller is still an ACTIVE member (D18). With groupId: the caller must be an ACTIVE LEADER of that group and
     * gets its assignments. status is an optional filter.
     */
    @GetMapping
    public ApiResponse<List<AssignmentResponse>> listAssignments(
            @RequestParam(required = false) AssignmentStatus status,
            @RequestParam(required = false) Long groupId) {
        return ApiResponse.ok(assignmentService.list(SecurityUtils.requireCurrentUserId(), status, groupId));
    }

    /**
     * Resolves the {@code TASK_ASSIGNMENT} notification reference for the current LEADER: returns only
     * {@code {groupId, taskId}} of the assignment's actual group. 404 for a missing assignment or deleted task; 403
     * for anyone who is not the current LEADER of that group (a former LEADER, a member, an outsider).
     */
    @GetMapping("/{id}")
    public ApiResponse<AssignmentDestinationResponse> getAssignmentDestination(@PathVariable Long id) {
        return ApiResponse.ok(assignmentService.destination(SecurityUtils.requireCurrentUserId(), id));
    }

    /**
     * ACTIVE LEADER of the task's group. For reassignment by taskId, personal, deleted and missing tasks give
     * the same 404; the assignee must be an ACTIVE member of the group.
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<AssignmentResponse> createAssignment(@Valid @RequestBody AssignmentCreateRequest request) {
        return ApiResponse.ok(assignmentService.create(SecurityUtils.requireCurrentUserId(), request));
    }

    /**
     * Assignee only, still an ACTIVE member of the group (else 403, D18); PENDING -> ACCEPTED, sets respondedAt.
     * The body {@code {taskVersion}} is the version of the content the assignee viewed (WP-5): missing -> 400
     * INVALID_INPUT; no longer current -> 409 STALE_VERSION, the assignment stays PENDING and nothing is written.
     */
    @PostMapping("/{id}/accept")
    public ApiResponse<AssignmentResponse> acceptAssignment(@PathVariable Long id,
                                                            @Valid @RequestBody AssignmentAcceptRequest request) {
        return ApiResponse.ok(assignmentService.accept(SecurityUtils.requireCurrentUserId(), id,
                request.taskVersion()));
    }

    /** Assignee only, still an ACTIVE member of the group (else 403, D18); PENDING -> DECLINED with a reason. */
    @PostMapping("/{id}/decline")
    public ApiResponse<AssignmentResponse> declineAssignment(@PathVariable Long id,
                                                            @Valid @RequestBody DeclineRequest request) {
        return ApiResponse.ok(assignmentService.decline(SecurityUtils.requireCurrentUserId(), id, request.reason()));
    }

    /**
     * ACTIVE LEADER of the task's group; PENDING/ACCEPTED -> REVOKED, respondedAt is kept as it was. The body
     * {@code {reason}} is required (nonblank, WP-4; a request without it is 400 INVALID_INPUT). The task stays
     * available for reassignment; a COMPLETED task must be reopened first (409 DATA_CONFLICT).
     */
    @PostMapping("/{id}/revoke")
    public ApiResponse<AssignmentResponse> revokeAssignment(@PathVariable Long id,
                                                            @Valid @RequestBody AssignmentReasonRequest request) {
        return ApiResponse.ok(assignmentService.revoke(SecurityUtils.requireCurrentUserId(), id, request.reason()));
    }

    /**
     * ACTIVE LEADER of the task's group; COMPLETED -> TODO with a nonblank reason ({@code version} = task version).
     * 409 DATA_CONFLICT when the assignment has ended, is not eligible, or the task is not COMPLETED; 409
     * STALE_VERSION for an old version; 403 for anyone but the current LEADER.
     */
    @PostMapping("/{id}/reopen")
    public ApiResponse<AssignmentResponse> reopenTask(@PathVariable Long id,
                                                      @Valid @RequestBody AssignmentReopenRequest request) {
        return ApiResponse.ok(assignmentService.reopen(SecurityUtils.requireCurrentUserId(), id, request));
    }

    /**
     * ACTIVE LEADER of the task's actual group; TODO/IN_PROGRESS -> CANCELLED with a nonblank reason
     * ({@code version} = task version). Ends the effective assignment, if any. 404 for a personal, deleted or
     * missing task; 409 DATA_CONFLICT for a COMPLETED (reopen first) or already CANCELLED task; 409 STALE_VERSION.
     */
    @PostMapping("/tasks/{taskId}/cancel")
    public ApiResponse<AssignmentTaskSummary> cancelTask(@PathVariable Long taskId,
                                                         @Valid @RequestBody AssignmentReopenRequest request) {
        return ApiResponse.ok(assignmentService.cancelTask(SecurityUtils.requireCurrentUserId(), taskId, request));
    }

    /**
     * Audit TGE-04 (TV1 2026-12-08): ACTIVE LEADER of the task's actual group; COMPLETED -> TODO with a nonblank
     * reason ({@code version} = task version) when no eligible assignment is in effect, e.g. after the assignee left.
     * The task is then unassigned and can be reassigned. 404 for a personal, deleted or missing task; 403 for anyone
     * but the current LEADER; 409 DATA_CONFLICT when the task is not COMPLETED or an eligible assignment is in effect
     * (use POST /{id}/reopen); 409 STALE_VERSION.
     */
    @PostMapping("/tasks/{taskId}/reopen")
    public ApiResponse<AssignmentTaskSummary> reopenGroupTask(@PathVariable Long taskId,
                                                              @Valid @RequestBody AssignmentReopenRequest request) {
        return ApiResponse.ok(assignmentService.reopenTask(SecurityUtils.requireCurrentUserId(), taskId, request));
    }

    /**
     * AS-03 (D17, changed by WP-4): the assignee of an ACCEPTED, eligible assignment, still an ACTIVE member of the
     * group, sets the task's status to TODO or IN_PROGRESS, or completes it (COMPLETED); the assignment stays
     * ACCEPTED (BR-15). Completing cancels the owner's sessions that have not ended. A COMPLETED task is reopened
     * only by the LEADER (POST /{id}/reopen). 400 INVALID_INPUT for CANCELLED; 403 for anyone else or a former
     * member; 404 missing assignment or deleted task; 409 DATA_CONFLICT if the assignment is not ACCEPTED or the
     * task is COMPLETED/CANCELLED; 409 STALE_VERSION if version is not current.
     * Order: the body is validated first, like {@code @Valid}, so an invalid body (CANCELLED included) is 400
     * before any 401/403/404/409 check runs.
     */
    @PatchMapping("/{id}/task-status")
    public ApiResponse<AssignmentResponse> changeTaskStatus(@PathVariable Long id,
                                                            @Valid @RequestBody AssignmentTaskStatusRequest request) {
        return ApiResponse.ok(assignmentService.changeTaskStatus(SecurityUtils.requireCurrentUserId(), id, request));
    }
}
