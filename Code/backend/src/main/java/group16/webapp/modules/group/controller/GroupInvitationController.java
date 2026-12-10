package group16.webapp.modules.group.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.group.dto.GroupInvitationRequest;
import group16.webapp.modules.group.dto.GroupInvitationResponse;
import group16.webapp.modules.group.entity.GroupInvitationStatus;
import group16.webapp.modules.group.service.GroupInvitationService;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * WP-2a group invitations (IMP-01 / AC-01). The Leader invites by email; only the recipient accepts or declines;
 * the Leader revokes. A pending invitation grants no group, task or member-list access. Lists default to PENDING
 * and are ordered newest first (createdAt desc, id desc).
 */
@RestController
@RequestMapping("/v1")
public class GroupInvitationController {

    private final GroupInvitationService invitationService;

    public GroupInvitationController(GroupInvitationService invitationService) {
        this.invitationService = invitationService;
    }

    @Operation(description = "ACTIVE LEADER only. Saves a PENDING invitation for an active registered account and "
            + "notifies it; membership is unchanged. 404 when the email has no active account; 409 DATA_CONFLICT for "
            + "a self-invite, an ACTIVE member or a second PENDING invitation for the same group and recipient. "
            + "429 TOO_MANY_REQUESTS after 20 attempts per inviting user per hour (every attempt counts, 404 and 409 "
            + "included).")
    @PostMapping("/groups/{groupId}/invitations")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<GroupInvitationResponse> invite(@PathVariable Long groupId,
                                                       @Valid @RequestBody GroupInvitationRequest request) {
        return ApiResponse.ok(invitationService.invite(SecurityUtils.requireCurrentUserId(), groupId, request));
    }

    @Operation(description = "ACTIVE LEADER only. The group's invitations in one state (default PENDING), newest "
            + "first, with the recipient's identity.")
    @GetMapping("/groups/{groupId}/invitations")
    public ApiResponse<PageResponse<GroupInvitationResponse>> listGroupInvitations(
            @PathVariable Long groupId,
            @RequestParam(defaultValue = "PENDING") GroupInvitationStatus status,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ApiResponse.ok(invitationService.listForGroup(SecurityUtils.requireCurrentUserId(), groupId, status,
                page, size));
    }

    @Operation(description = "The caller's own invitations in one state (default PENDING), newest first. Minimal "
            + "projection: group id appears only once an invitation is ACCEPTED.")
    @GetMapping("/group-invitations")
    public ApiResponse<PageResponse<GroupInvitationResponse>> listMyInvitations(
            @RequestParam(defaultValue = "PENDING") GroupInvitationStatus status,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return ApiResponse.ok(
                invitationService.listForRecipient(SecurityUtils.requireCurrentUserId(), status, page, size));
    }

    @Operation(description = "Shared by both notification audiences. The recipient gets the minimal projection "
            + "(groupId only after acceptance). The current LEADER of the invitation's group gets the management "
            + "projection with groupId and the recipient's identity. A former LEADER, an unrelated caller and an "
            + "unknown id all get 404 RESOURCE_NOT_FOUND.")
    @GetMapping("/group-invitations/{invitationId}")
    public ApiResponse<GroupInvitationResponse> getInvitation(@PathVariable Long invitationId) {
        return ApiResponse.ok(invitationService.get(SecurityUtils.requireCurrentUserId(), invitationId));
    }

    @Operation(description = "Recipient only (404 for anyone else). PENDING to ACCEPTED and exactly one ACTIVE MEMBER "
            + "row in the same transaction. 409 DATA_CONFLICT when the invitation is not PENDING or the inviter no "
            + "longer leads the group.")
    @PostMapping("/group-invitations/{invitationId}/accept")
    public ApiResponse<GroupInvitationResponse> accept(@PathVariable Long invitationId) {
        return ApiResponse.ok(invitationService.accept(SecurityUtils.requireCurrentUserId(), invitationId));
    }

    @Operation(description = "Recipient only (404 for anyone else). PENDING to DECLINED; membership is unchanged. "
            + "409 DATA_CONFLICT when the invitation is not PENDING.")
    @PostMapping("/group-invitations/{invitationId}/decline")
    public ApiResponse<GroupInvitationResponse> decline(@PathVariable Long invitationId) {
        return ApiResponse.ok(invitationService.decline(SecurityUtils.requireCurrentUserId(), invitationId));
    }

    @Operation(description = "ACTIVE LEADER of the group only. PENDING to REVOKED. 404 when the invitation is not in "
            + "this group; 409 DATA_CONFLICT when it is not PENDING.")
    @PostMapping("/groups/{groupId}/invitations/{invitationId}/revoke")
    public ApiResponse<GroupInvitationResponse> revoke(@PathVariable Long groupId, @PathVariable Long invitationId) {
        return ApiResponse.ok(invitationService.revoke(SecurityUtils.requireCurrentUserId(), groupId, invitationId));
    }
}
