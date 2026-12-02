package group16.webapp.modules.group.repository;

import group16.webapp.modules.group.entity.GroupInvitation;
import group16.webapp.modules.group.entity.GroupInvitationStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface GroupInvitationRepository extends JpaRepository<GroupInvitation, Long> {

    /**
     * The group of an invitation, read without loading the entity: an invitation-id command finds its group,
     * locks it (D16 group-first order) and only then loads the invitation, so it never validates a stale copy.
     */
    @Query("select i.groupId from GroupInvitation i where i.id = :id")
    Optional<Long> findGroupIdById(@Param("id") Long id);

    boolean existsByGroupIdAndRecipientUserIdAndStatus(Long groupId, Long recipientUserId,
                                                       GroupInvitationStatus status);

    /** The caller's own invitations in one state; the Pageable carries the stable sort (createdAt desc, id desc). */
    Page<GroupInvitation> findByRecipientUserIdAndStatus(Long recipientUserId, GroupInvitationStatus status,
                                                         Pageable pageable);

    Page<GroupInvitation> findByGroupIdAndStatus(Long groupId, GroupInvitationStatus status, Pageable pageable);

    /** PENDING invitations a Leader issued in one group, oldest first (for the hand-over revoke). */
    List<GroupInvitation> findByGroupIdAndInviterUserIdAndStatusOrderByIdAsc(Long groupId, Long inviterUserId,
                                                                           GroupInvitationStatus status);
}
