package group16.webapp.modules.assignment.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.assignment.api.AssignmentStatus;
import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.dto.AssignmentResponse;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.dto.DeclineRequest;
import group16.webapp.modules.assignment.service.AssignmentService;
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

    public AssignmentController(AssignmentService assignmentService) {
        this.assignmentService = assignmentService;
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
     * ACTIVE LEADER of the task's group. For reassignment by taskId, personal, deleted and missing tasks give
     * the same 404; the assignee must be an ACTIVE member of the group.
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<AssignmentResponse> createAssignment(@Valid @RequestBody AssignmentCreateRequest request) {
        return ApiResponse.ok(assignmentService.create(SecurityUtils.requireCurrentUserId(), request));
    }

    /** Assignee only, still an ACTIVE member of the group (else 403, D18); PENDING -> ACCEPTED, sets respondedAt. */
    @PostMapping("/{id}/accept")
    public ApiResponse<AssignmentResponse> acceptAssignment(@PathVariable Long id) {
        return ApiResponse.ok(assignmentService.accept(SecurityUtils.requireCurrentUserId(), id));
    }

    /** Assignee only, still an ACTIVE member of the group (else 403, D18); PENDING -> DECLINED with a reason. */
    @PostMapping("/{id}/decline")
    public ApiResponse<AssignmentResponse> declineAssignment(@PathVariable Long id,
                                                            @Valid @RequestBody DeclineRequest request) {
        return ApiResponse.ok(assignmentService.decline(SecurityUtils.requireCurrentUserId(), id, request.reason()));
    }

    /** ACTIVE LEADER of the task's group; PENDING/ACCEPTED -> REVOKED, respondedAt is kept as it was. */
    @PostMapping("/{id}/revoke")
    public ApiResponse<AssignmentResponse> revokeAssignment(@PathVariable Long id) {
        return ApiResponse.ok(assignmentService.revoke(SecurityUtils.requireCurrentUserId(), id));
    }

    /**
     * AS-03 (D17): the assignee of an ACCEPTED assignment, still an ACTIVE member of the group, sets the task's
     * status to TODO, IN_PROGRESS or COMPLETED; the assignment stays ACCEPTED (BR-15). 400 INVALID_INPUT for
     * CANCELLED; 403 for anyone else or a former member; 404 missing assignment or deleted task; 409 DATA_CONFLICT
     * if the assignment is not ACCEPTED or the task is CANCELLED; 409 STALE_VERSION if version is not current.
     * Order: the body is validated first, like {@code @Valid}, so an invalid body (CANCELLED included) is 400
     * before any 401/403/404/409 check runs.
     */
    @PatchMapping("/{id}/task-status")
    public ApiResponse<AssignmentResponse> changeTaskStatus(@PathVariable Long id,
                                                            @Valid @RequestBody AssignmentTaskStatusRequest request) {
        return ApiResponse.ok(assignmentService.changeTaskStatus(SecurityUtils.requireCurrentUserId(), id, request));
    }
}
