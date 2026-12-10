package group16.webapp.modules.group.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.group.api.GroupAccessApi;
import group16.webapp.modules.group.api.GroupMembershipEndListener;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.api.MembershipStatus;
import group16.webapp.modules.group.dto.GroupRequest;
import group16.webapp.modules.group.dto.GroupResponse;
import group16.webapp.modules.group.dto.GroupSummaryResponse;
import group16.webapp.modules.group.dto.LeaderTransferRequest;
import group16.webapp.modules.group.dto.MemberResponse;
import group16.webapp.modules.group.dto.RoleUpdateRequest;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.modules.group.service.GroupInvitationService;
import group16.webapp.modules.group.service.GroupService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;

@Service
public class GroupServiceImpl implements GroupService, GroupAccessApi {

    private final TeamGroupRepository groupRepository;
    private final GroupMemberRepository memberRepository;
    private final UserApi userApi;
    private final GroupInvitationService invitationService;
    /** Resolved lazily: the assignment module depends on this one (GroupAccessApi), so no constructor cycle. */
    private final ObjectProvider<GroupMembershipEndListener> membershipEndListeners;

    public GroupServiceImpl(TeamGroupRepository groupRepository, GroupMemberRepository memberRepository,
                            UserApi userApi, GroupInvitationService invitationService,
                            ObjectProvider<GroupMembershipEndListener> membershipEndListeners) {
        this.groupRepository = groupRepository;
        this.memberRepository = memberRepository;
        this.userApi = userApi;
        this.invitationService = invitationService;
        this.membershipEndListeners = membershipEndListeners;
    }

    @Override
    @Transactional(readOnly = true)
    public List<GroupSummaryResponse> listMyGroups(Long callerId) {
        requireActiveCaller(callerId);
        Map<Long, GroupRole> roleByGroup = memberRepository.findByUserIdAndStatus(callerId, MembershipStatus.ACTIVE)
                .stream()
                .collect(Collectors.toMap(GroupMember::getGroupId, GroupMember::getRole));
        return groupRepository.findAllById(roleByGroup.keySet()).stream()
                .sorted(Comparator.comparing(TeamGroup::getId))
                .map(g -> new GroupSummaryResponse(g.getId(), g.getGroupName(), roleByGroup.get(g.getId())))
                .toList();
    }

    @Override
    @Transactional
    public GroupResponse createGroup(Long callerId, GroupRequest request) {
        requireActiveCaller(callerId);
        TeamGroup group = groupRepository.save(
                new TeamGroup(callerId, request.groupName().trim(), normalizeDescription(request.description())));
        memberRepository.save(new GroupMember(group.getId(), callerId, GroupRole.LEADER, Instant.now()));
        return toResponse(group);
    }

    @Override
    @Transactional(readOnly = true)
    public GroupResponse getGroup(Long callerId, Long groupId) {
        requireActiveCaller(callerId);
        TeamGroup group = requireGroup(groupId);
        requireActiveMembership(groupId, callerId);
        return toResponse(group);
    }

    @Override
    @Transactional
    public GroupResponse updateGroup(Long callerId, Long groupId, GroupRequest request) {
        requireActiveCaller(callerId);
        // Lock first, so a concurrent demotion or removal of the caller is committed before the role is checked.
        TeamGroup group = lockGroup(groupId);
        requireAllowed(groupId, callerId, GroupRole::canUpdateGroup);
        group.update(request.groupName().trim(), normalizeDescription(request.description()));
        return toResponse(groupRepository.saveAndFlush(group));
    }

    // ---------- GR-03 membership mutations (serialized per group by the TeamGroup row lock) ----------

    @Override
    @Transactional
    public MemberResponse changeMemberRole(Long callerId, Long groupId, Long userId, RoleUpdateRequest request) {
        requireActiveCaller(callerId);
        lockGroup(groupId);
        requireAllowed(groupId, callerId, GroupRole::canChangeMemberRoles);
        GroupMember target = findActiveMember(groupId, userId);
        if (target.getRole() != request.role()) {
            // D16: leadership changes only through transferLeadership or the LEADER leaving with a successor.
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        return toMemberResponse(target, userApi.findById(userId).orElse(null));
    }

    @Override
    @Transactional
    public GroupResponse transferLeadership(Long callerId, Long groupId, LeaderTransferRequest request) {
        requireActiveCaller(callerId);
        TeamGroup group = lockGroup(groupId);
        GroupMember caller = requireAllowed(groupId, callerId, GroupRole::canTransferLeadership);
        Long newLeaderId = request.newLeaderUserId();
        if (newLeaderId.equals(callerId)) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        GroupMember newLeader = findActiveMember(groupId, newLeaderId);
        userApi.findById(newLeaderId)
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        handOver(caller, newLeader, false);
        return toResponse(group);
    }

    @Override
    @Transactional
    public void removeMember(Long callerId, Long groupId, Long userId, Long expectedSuccessorUserId) {
        boolean selfLeave = userId.equals(callerId);
        if (!selfLeave && expectedSuccessorUserId != null) {
            throw new AppException(ErrorCode.INVALID_INPUT);
        }
        requireActiveCaller(callerId);
        lockGroup(groupId);
        if (!selfLeave) {
            requireAllowed(groupId, callerId, GroupRole::canRemoveMembers);
            GroupMember target = findActiveMember(groupId, userId);
            if (target.getRole() == GroupRole.LEADER) {
                // Unreachable while D16 holds (the caller is the only LEADER); kept as a guard.
                throw new AppException(ErrorCode.DATA_CONFLICT);
            }
            // WP-4: the member's assignments end (and their schedules are reconciled) with the group still locked.
            notifyMembershipEnding(groupId, userId, GroupMembershipEndListener.Kind.REMOVED, callerId, callerId);
            target.deactivate(now());
            memberRepository.saveAndFlush(target);
            return;
        }
        GroupMember caller = requireActiveMembership(groupId, callerId);
        if (caller.getRole() != GroupRole.LEADER) {
            if (expectedSuccessorUserId != null) {
                // The client still believes the caller is the LEADER.
                throw new AppException(ErrorCode.STALE_VERSION);
            }
            notifyMembershipEnding(groupId, callerId, GroupMembershipEndListener.Kind.LEFT, callerId,
                    activeLeaderId(groupId).orElse(null));
            caller.deactivate(now());
            memberRepository.saveAndFlush(caller);
            return;
        }
        ActiveMembers active = loadActiveMembers(groupId);
        Long successorId = pickSuccessor(active.members(), active.users(), callerId);
        if (successorId == null) {
            leaveAsLastMember(groupId, caller, active, expectedSuccessorUserId);
            return;
        }
        if (!successorId.equals(expectedSuccessorUserId)) {
            throw new AppException(ErrorCode.STALE_VERSION);
        }
        GroupMember successor = active.members().stream()
                .filter(m -> m.getUserId().equals(successorId))
                .findFirst()
                .orElseThrow();
        handOver(caller, successor, true);
    }

    /**
     * Audit TGE-03 (TV1 2026-12-08): a LEADER who is the group's only ACTIVE member may leave; the group is then left
     * with no ACTIVE member (D16 allows that), the invitations the LEADER issued are revoked and the listeners get
     * {@code leaderAfterUserId = null} (the group event module cancels the group's events that have not ended).
     * Other ACTIVE members whose accounts are inactive still block the leave (409 DATA_CONFLICT), because the group
     * would keep members without a LEADER. A client that names a successor is stale (409 STALE_VERSION).
     */
    private void leaveAsLastMember(Long groupId, GroupMember caller, ActiveMembers active,
                                   Long expectedSuccessorUserId) {
        if (active.members().size() != 1) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        if (expectedSuccessorUserId != null) {
            throw new AppException(ErrorCode.STALE_VERSION);
        }
        invitationService.revokePendingIssuedBy(groupId, caller.getUserId());
        notifyMembershipEnding(groupId, caller.getUserId(), GroupMembershipEndListener.Kind.LEFT,
                caller.getUserId(), null);
        caller.deactivate(now());
        memberRepository.saveAndFlush(caller);
    }

    /**
     * The old LEADER is demoted (or deactivated when leaving) and flushed before the new one is promoted, because
     * the V11 partial unique index allows one ACTIVE LEADER per group and is not deferrable.
     */
    private void handOver(GroupMember oldLeader, GroupMember newLeader, boolean oldLeaderLeaves) {
        // WP-2a: invitations issued by the outgoing LEADER end here (group lock already held by the caller).
        invitationService.revokePendingIssuedBy(oldLeader.getGroupId(), oldLeader.getUserId());
        if (oldLeaderLeaves) {
            notifyMembershipEnding(oldLeader.getGroupId(), oldLeader.getUserId(),
                    GroupMembershipEndListener.Kind.LEFT, oldLeader.getUserId(), newLeader.getUserId());
            oldLeader.deactivate(now());
        } else {
            oldLeader.changeRole(GroupRole.MEMBER);
        }
        memberRepository.saveAndFlush(oldLeader);
        newLeader.changeRole(GroupRole.LEADER);
        memberRepository.saveAndFlush(newLeader);
    }

    /** Group row already locked FOR UPDATE by the caller; listeners lock assignments and reconcile schedules. */
    private void notifyMembershipEnding(Long groupId, Long userId, GroupMembershipEndListener.Kind kind,
                                        Long actorUserId, Long leaderAfterUserId) {
        membershipEndListeners.orderedStream()
                .forEach(listener -> listener.onMembershipEnding(groupId, userId, kind, actorUserId,
                        leaderAfterUserId));
    }

    // ---------- GroupAccessApi ----------

    @Override
    @Transactional(readOnly = true)
    public void requireMember(Long groupId, Long userId) {
        requireGroup(groupId);
        requireActiveMembership(groupId, userId);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void requireMemberLocked(Long groupId, Long userId) {
        groupRepository.findByIdForShare(groupId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        // A new statement after the lock: under READ COMMITTED it sees any membership change committed before it.
        requireActiveMembership(groupId, userId);
    }

    @Override
    @Transactional(readOnly = true)
    public void requireLeader(Long groupId, Long userId) {
        requireGroup(groupId);
        requireActiveLeader(groupId, userId);
    }

    @Override
    @Transactional(readOnly = true)
    public boolean isActiveMember(Long groupId, Long userId) {
        return groupRepository.existsById(groupId)
                && memberRepository.findByGroupIdAndUserIdAndStatus(groupId, userId, MembershipStatus.ACTIVE)
                        .isPresent();
    }

    @Override
    @Transactional(readOnly = true)
    public List<Long> memberIds(Long groupId) {
        if (!groupRepository.existsById(groupId)) {
            return List.of();
        }
        return memberRepository.findByGroupIdAndStatusOrderByJoinedAtAscIdAsc(groupId, MembershipStatus.ACTIVE)
                .stream().map(GroupMember::getUserId).toList();
    }

    @Override
    @Transactional(readOnly = true)
    public Set<Long> activeGroupIds(Long userId) {
        if (userId == null) {
            return Set.of();
        }
        return memberRepository.findByUserIdAndStatus(userId, MembershipStatus.ACTIVE).stream()
                .map(GroupMember::getGroupId)
                .collect(Collectors.toUnmodifiableSet());
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void lockGroupsShared(Collection<Long> groupIds) {
        if (groupIds == null) {
            return;
        }
        for (Long groupId : new TreeSet<>(groupIds)) {
            groupRepository.findByIdForShare(groupId)
                    .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        }
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void lockGroupExclusive(Long groupId) {
        lockGroup(groupId);
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<Long> activeLeaderId(Long groupId) {
        if (groupId == null) {
            return Optional.empty();
        }
        return memberRepository.findByGroupIdAndStatusOrderByJoinedAtAscIdAsc(groupId, MembershipStatus.ACTIVE)
                .stream()
                .filter(m -> m.getRole() == GroupRole.LEADER)
                .map(GroupMember::getUserId)
                .findFirst();
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<Instant> activeJoinedAt(Long groupId, Long userId) {
        if (groupId == null || userId == null) {
            return Optional.empty();
        }
        return memberRepository.findByGroupIdAndUserIdAndStatus(groupId, userId, MembershipStatus.ACTIVE)
                .map(GroupMember::getJoinedAt);
    }

    @Override
    @Transactional(readOnly = true)
    public Map<Long, Instant> activeJoinedAtByGroup(Long userId) {
        if (userId == null) {
            return Map.of();
        }
        return memberRepository.findByUserIdAndStatus(userId, MembershipStatus.ACTIVE).stream()
                .collect(Collectors.toUnmodifiableMap(GroupMember::getGroupId, GroupMember::getJoinedAt));
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<String> groupName(Long groupId) {
        if (groupId == null) {
            return Optional.empty();
        }
        return groupRepository.findById(groupId).map(TeamGroup::getGroupName);
    }

    /** SELECT ... FOR UPDATE on the group; must run before any membership of the group is read. */
    private TeamGroup lockGroup(Long groupId) {
        return groupRepository.findByIdForUpdate(groupId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
    }

    private GroupMember requireActiveLeader(Long groupId, Long userId) {
        return requireAllowed(groupId, userId, role -> role == GroupRole.LEADER);
    }

    /** 403 FORBIDDEN unless the user is an ACTIVE member whose role grants the permission. */
    private GroupMember requireAllowed(Long groupId, Long userId, Predicate<GroupRole> permission) {
        GroupMember member = requireActiveMembership(groupId, userId);
        if (!permission.test(member.getRole())) {
            throw new AppException(ErrorCode.FORBIDDEN);
        }
        return member;
    }

    private GroupMember findActiveMember(Long groupId, Long userId) {
        return memberRepository.findByGroupIdAndUserIdAndStatus(groupId, userId, MembershipStatus.ACTIVE)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
    }

    private static Instant now() {
        return Instant.now().truncatedTo(ChronoUnit.MILLIS);
    }

    /** A token stays valid for 24h, so a deleted or deactivated account must be rejected here. */
    private void requireActiveCaller(Long callerId) {
        userApi.findById(callerId)
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
    }

    private TeamGroup requireGroup(Long groupId) {
        return groupRepository.findById(groupId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
    }

    private GroupMember requireActiveMembership(Long groupId, Long callerId) {
        return memberRepository.findByGroupIdAndUserIdAndStatus(groupId, callerId, MembershipStatus.ACTIVE)
                .orElseThrow(() -> new AppException(ErrorCode.FORBIDDEN));
    }

    /** ACTIVE members in contract order (joinedAt, then id) with their accounts; missing accounts are absent. */
    private record ActiveMembers(List<GroupMember> members, Map<Long, UserSummary> users) {}

    /** Loads other members' details; call only after the caller's access has been checked. */
    private ActiveMembers loadActiveMembers(Long groupId) {
        List<GroupMember> members = memberRepository
                .findByGroupIdAndStatusOrderByJoinedAtAscIdAsc(groupId, MembershipStatus.ACTIVE);
        Map<Long, UserSummary> users = members.stream()
                .flatMap(m -> userApi.findById(m.getUserId()).stream())
                .collect(Collectors.toMap(UserSummary::id, Function.identity()));
        return new ActiveMembers(members, users);
    }

    /**
     * The member who becomes LEADER when {@code leaderUserId} leaves: the first other member, in the given order,
     * whose account exists and is active; {@code null} when there is none. The single rule for both the DELETE check
     * and {@link GroupResponse#successorUserId()} (D16, O1, O10).
     */
    static Long pickSuccessor(List<GroupMember> orderedActiveMembers, Map<Long, UserSummary> usersById,
                              Long leaderUserId) {
        for (GroupMember member : orderedActiveMembers) {
            Long userId = member.getUserId();
            UserSummary user = usersById.get(userId);
            if (!userId.equals(leaderUserId) && user != null && user.active()) {
                return userId;
            }
        }
        return null;
    }

    /** Includes other members' details; call only after the caller's access has been checked. */
    private GroupResponse toResponse(TeamGroup group) {
        ActiveMembers active = loadActiveMembers(group.getId());
        Long leaderId = active.members().stream()
                .filter(m -> m.getRole() == GroupRole.LEADER)
                .map(GroupMember::getUserId)
                .findFirst()
                .orElse(null);
        Long successorId = leaderId == null ? null : pickSuccessor(active.members(), active.users(), leaderId);
        List<MemberResponse> memberResponses = active.members().stream()
                .map(m -> toMemberResponse(m, active.users().get(m.getUserId())))
                .toList();
        return new GroupResponse(group.getId(), group.getGroupName(), group.getDescription(),
                group.getCreatedByUserId(), memberResponses, successorId);
    }

    private static MemberResponse toMemberResponse(GroupMember member, UserSummary user) {
        return new MemberResponse(member.getUserId(),
                user == null ? null : user.fullName(),
                user == null ? null : user.email(),
                member.getRole(), member.getStatus(), member.getJoinedAt());
    }

    /** The column is NOT NULL; a missing description is stored as an empty string (GroupRequest contract). */
    private static String normalizeDescription(String description) {
        return description == null ? "" : description;
    }
}
