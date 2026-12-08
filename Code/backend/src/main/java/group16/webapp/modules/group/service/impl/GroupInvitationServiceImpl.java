package group16.webapp.modules.group.service.impl;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.ratelimit.RateLimiter;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.api.MembershipStatus;
import group16.webapp.modules.group.dto.GroupInvitationRequest;
import group16.webapp.modules.group.dto.GroupInvitationResponse;
import group16.webapp.modules.group.entity.GroupInvitation;
import group16.webapp.modules.group.entity.GroupInvitationStatus;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupInvitationRepository;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.modules.group.service.GroupInvitationService;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * WP-2a. Works on the group repositories directly (not on {@code GroupServiceImpl}), so membership hand-over can call
 * {@link #revokePendingIssuedBy} without a dependency cycle. Notifications are written in the same transaction through
 * {@link NotificationApi}; their texts carry no names, emails or group data.
 */
@Service
public class GroupInvitationServiceImpl implements GroupInvitationService {

    static final String REFERENCE_TYPE = "GROUP_INVITATION";
    static final String RATE_LIMIT_KEY_PREFIX = "group-invite:";

    private static final Sort STABLE_ORDER = Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id"));

    private final GroupInvitationRepository invitationRepository;
    private final TeamGroupRepository groupRepository;
    private final GroupMemberRepository memberRepository;
    private final UserApi userApi;
    private final NotificationApi notificationApi;
    private final RateLimiter rateLimiter;
    private final int invitesPerInviterPerHour;

    public GroupInvitationServiceImpl(GroupInvitationRepository invitationRepository,
                                      TeamGroupRepository groupRepository,
                                      GroupMemberRepository memberRepository, UserApi userApi,
                                      NotificationApi notificationApi, RateLimiter rateLimiter,
                                      @Value("${app.group.invitation-rate-limit.per-inviter-per-hour}")
                                      int invitesPerInviterPerHour) {
        this.invitationRepository = invitationRepository;
        this.groupRepository = groupRepository;
        this.memberRepository = memberRepository;
        this.userApi = userApi;
        this.notificationApi = notificationApi;
        this.rateLimiter = rateLimiter;
        this.invitesPerInviterPerHour = invitesPerInviterPerHour;
    }

    @Override
    @Transactional
    public GroupInvitationResponse invite(Long callerId, Long groupId, GroupInvitationRequest request) {
        requireActiveCaller(callerId);
        TeamGroup group = lockGroup(groupId);
        requireLeader(groupId, callerId);
        // TGE-02 (TV1 2026-12-08): every attempt by the LEADER counts, unknown emails (404) and conflicts (409)
        // included, so the 404/201 difference cannot be used to check many emails; over the limit 429.
        if (!rateLimiter.tryAcquire(RATE_LIMIT_KEY_PREFIX + callerId, invitesPerInviterPerHour, Duration.ofHours(1))) {
            throw new AppException(ErrorCode.TOO_MANY_REQUESTS);
        }
        UserSummary target = userApi.findByEmail(request.email())
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        if (target.id().equals(callerId)
                || memberRepository.findByGroupIdAndUserIdAndStatus(groupId, target.id(), MembershipStatus.ACTIVE)
                        .isPresent()
                || invitationRepository.existsByGroupIdAndRecipientUserIdAndStatus(groupId, target.id(),
                        GroupInvitationStatus.PENDING)) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        GroupInvitation saved;
        try {
            saved = invitationRepository.saveAndFlush(new GroupInvitation(groupId, callerId, target.id()));
        } catch (DataIntegrityViolationException e) {
            // The V17 partial unique index (PostgreSQL) rejected a second PENDING row.
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        notificationApi.notify(target.id(), NotificationType.GROUP_INVITED,
                "Bạn được mời vào một nhóm",
                "Trưởng nhóm vừa mời bạn tham gia một nhóm. Hãy mở lời mời để chấp nhận hoặc từ chối.",
                REFERENCE_TYPE, saved.getId());
        return leaderView(saved, group, userApi.findById(callerId).orElse(null), target);
    }

    @Override
    @Transactional(readOnly = true)
    public PageResponse<GroupInvitationResponse> listForGroup(Long callerId, Long groupId,
                                                             GroupInvitationStatus status, int page, int size) {
        requireActiveCaller(callerId);
        TeamGroup group = groupRepository.findById(groupId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        requireLeader(groupId, callerId);
        Page<GroupInvitation> result =
                invitationRepository.findByGroupIdAndStatus(groupId, status, pageable(page, size));
        Map<Long, UserSummary> users = usersOf(result.getContent());
        return PageResponse.from(result.map(i -> leaderView(i, group, users.get(i.getInviterUserId()),
                users.get(i.getRecipientUserId()))));
    }

    @Override
    @Transactional(readOnly = true)
    public PageResponse<GroupInvitationResponse> listForRecipient(Long callerId, GroupInvitationStatus status,
                                                                 int page, int size) {
        requireActiveCaller(callerId);
        Page<GroupInvitation> result =
                invitationRepository.findByRecipientUserIdAndStatus(callerId, status, pageable(page, size));
        Map<Long, UserSummary> users = usersOf(result.getContent());
        Map<Long, TeamGroup> groups = groupsOf(result.getContent());
        return PageResponse.from(result.map(
                i -> recipientView(i, groups.get(i.getGroupId()), users.get(i.getInviterUserId()))));
    }

    @Override
    @Transactional(readOnly = true)
    public GroupInvitationResponse get(Long callerId, Long invitationId) {
        requireActiveCaller(callerId);
        GroupInvitation invitation = invitationRepository.findById(invitationId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        TeamGroup group = groupRepository.findById(invitation.getGroupId())
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        UserSummary inviter = userApi.findById(invitation.getInviterUserId()).orElse(null);
        if (invitation.getRecipientUserId().equals(callerId)) {
            return recipientView(invitation, group, inviter);
        }
        // The group is resolved from the invitation and the caller's current leadership is checked now, so a former
        // LEADER and an unrelated account are indistinguishable from an unknown id.
        if (!isActiveLeader(invitation.getGroupId(), callerId)) {
            throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
        }
        return leaderView(invitation, group, inviter, userApi.findById(invitation.getRecipientUserId()).orElse(null));
    }

    @Override
    @Transactional
    public GroupInvitationResponse accept(Long callerId, Long invitationId) {
        requireActiveCaller(callerId);
        GroupInvitation invitation = lockedPendingInvitation(callerId, invitationId);
        Long groupId = invitation.getGroupId();
        // The inviter must still hold Leader authority; hand-over revokes the outgoing Leader's invitations, so a
        // mismatch here means the invitation is stale.
        if (!isActiveLeader(groupId, invitation.getInviterUserId())) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        Instant now = now();
        GroupMember member = memberRepository.findByGroupIdAndUserId(groupId, callerId).orElse(null);
        if (member == null) {
            member = new GroupMember(groupId, callerId, GroupRole.MEMBER, now);
        } else if (member.getStatus() == MembershipStatus.ACTIVE) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        } else {
            member.reactivate(now);
        }
        memberRepository.saveAndFlush(member);
        invitation.resolve(GroupInvitationStatus.ACCEPTED, now);
        invitationRepository.saveAndFlush(invitation);
        notificationApi.notify(invitation.getInviterUserId(), NotificationType.GROUP_INVITE_ACCEPTED,
                "Lời mời vào nhóm đã được chấp nhận",
                "Một người bạn mời đã chấp nhận và tham gia nhóm.", REFERENCE_TYPE, invitation.getId());
        return recipientView(invitation, groupRepository.findById(groupId).orElseThrow(),
                userApi.findById(invitation.getInviterUserId()).orElse(null));
    }

    @Override
    @Transactional
    public GroupInvitationResponse decline(Long callerId, Long invitationId) {
        requireActiveCaller(callerId);
        GroupInvitation invitation = lockedPendingInvitation(callerId, invitationId);
        invitation.resolve(GroupInvitationStatus.DECLINED, now());
        invitationRepository.saveAndFlush(invitation);
        if (isActiveLeader(invitation.getGroupId(), invitation.getInviterUserId())) {
            notificationApi.notify(invitation.getInviterUserId(), NotificationType.GROUP_INVITE_DECLINED,
                    "Lời mời vào nhóm đã bị từ chối",
                    "Một người bạn mời đã từ chối lời mời vào nhóm.", REFERENCE_TYPE, invitation.getId());
        }
        return recipientView(invitation, groupRepository.findById(invitation.getGroupId()).orElseThrow(),
                userApi.findById(invitation.getInviterUserId()).orElse(null));
    }

    @Override
    @Transactional
    public GroupInvitationResponse revoke(Long callerId, Long groupId, Long invitationId) {
        requireActiveCaller(callerId);
        TeamGroup group = lockGroup(groupId);
        requireLeader(groupId, callerId);
        GroupInvitation invitation = invitationRepository.findById(invitationId)
                .filter(i -> i.getGroupId().equals(groupId))
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        if (!invitation.isPending()) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        revokeAndNotify(invitation);
        return leaderView(invitation, group, userApi.findById(invitation.getInviterUserId()).orElse(null),
                userApi.findById(invitation.getRecipientUserId()).orElse(null));
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void revokePendingIssuedBy(Long groupId, Long leaderUserId) {
        invitationRepository.findByGroupIdAndInviterUserIdAndStatusOrderByIdAsc(groupId, leaderUserId,
                GroupInvitationStatus.PENDING).forEach(this::revokeAndNotify);
    }

    private void revokeAndNotify(GroupInvitation invitation) {
        invitation.resolve(GroupInvitationStatus.REVOKED, now());
        invitationRepository.saveAndFlush(invitation);
        notificationApi.notify(invitation.getRecipientUserId(), NotificationType.GROUP_INVITE_REVOKED,
                "Lời mời vào nhóm đã bị thu hồi",
                "Một lời mời vào nhóm gửi cho bạn đã bị thu hồi.", REFERENCE_TYPE, invitation.getId());
    }

    /**
     * Invitation-id command: find the group without loading the invitation, take the group lock (D16 group-first
     * order), then load the invitation and validate it. 404 unless the caller is the recipient (no existence oracle
     * for other accounts), 409 DATA_CONFLICT when it is not PENDING.
     */
    private GroupInvitation lockedPendingInvitation(Long callerId, Long invitationId) {
        Long groupId = invitationRepository.findGroupIdById(invitationId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        lockGroup(groupId);
        GroupInvitation invitation = invitationRepository.findById(invitationId)
                .filter(i -> i.getRecipientUserId().equals(callerId))
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        if (!invitation.isPending()) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        return invitation;
    }

    // ---------- helpers ----------

    private TeamGroup lockGroup(Long groupId) {
        return groupRepository.findByIdForUpdate(groupId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
    }

    /** 403 FORBIDDEN unless the user is an ACTIVE member whose role may invite. */
    private void requireLeader(Long groupId, Long userId) {
        GroupMember member = memberRepository.findByGroupIdAndUserIdAndStatus(groupId, userId, MembershipStatus.ACTIVE)
                .orElseThrow(() -> new AppException(ErrorCode.FORBIDDEN));
        if (!member.getRole().canAddMembers()) {
            throw new AppException(ErrorCode.FORBIDDEN);
        }
    }

    private boolean isActiveLeader(Long groupId, Long userId) {
        return memberRepository.findByGroupIdAndUserIdAndStatus(groupId, userId, MembershipStatus.ACTIVE)
                .filter(m -> m.getRole() == GroupRole.LEADER)
                .isPresent();
    }

    /** A token stays valid for 24h, so a deleted or deactivated account must be rejected here. */
    private void requireActiveCaller(Long callerId) {
        userApi.findById(callerId)
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
    }

    private static Pageable pageable(int page, int size) {
        return PageRequest.of(page, size, STABLE_ORDER);
    }

    private static Instant now() {
        return Instant.now().truncatedTo(ChronoUnit.MILLIS);
    }

    private Map<Long, UserSummary> usersOf(List<GroupInvitation> invitations) {
        Map<Long, UserSummary> users = new HashMap<>();
        for (GroupInvitation i : invitations) {
            for (Long id : List.of(i.getInviterUserId(), i.getRecipientUserId())) {
                if (!users.containsKey(id)) {
                    userApi.findById(id).ifPresent(u -> users.put(id, u));
                }
            }
        }
        return users;
    }

    private Map<Long, TeamGroup> groupsOf(List<GroupInvitation> invitations) {
        return groupRepository.findAllById(invitations.stream().map(GroupInvitation::getGroupId).distinct().toList())
                .stream().collect(Collectors.toMap(TeamGroup::getId, Function.identity()));
    }

    /** Minimal projection: groupId only once the invitation is ACCEPTED; no recipient fields. */
    private static GroupInvitationResponse recipientView(GroupInvitation i, TeamGroup group, UserSummary inviter) {
        return new GroupInvitationResponse(i.getId(), GroupInvitationResponse.RECIPIENT, group.getGroupName(),
                group.getDescription(), inviter == null ? null : inviter.fullName(), i.getStatus(), i.getCreatedAt(),
                i.getResolvedAt(), i.getStatus() == GroupInvitationStatus.ACCEPTED ? i.getGroupId() : null,
                null, null, null);
    }

    private static GroupInvitationResponse leaderView(GroupInvitation i, TeamGroup group, UserSummary inviter,
                                                      UserSummary recipient) {
        return new GroupInvitationResponse(i.getId(), GroupInvitationResponse.LEADER, group.getGroupName(),
                group.getDescription(), inviter == null ? null : inviter.fullName(), i.getStatus(), i.getCreatedAt(),
                i.getResolvedAt(), i.getGroupId(), i.getRecipientUserId(),
                recipient == null ? null : recipient.fullName(), recipient == null ? null : recipient.email());
    }
}
