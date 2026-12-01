package group16.webapp.modules.group.entity;

import group16.webapp.common.entity.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EntityListeners;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import org.springframework.data.annotation.CreatedDate;
import org.springframework.data.jpa.domain.support.AuditingEntityListener;

import java.time.Instant;

/**
 * A Leader's invitation of an existing account to a group (V17 {@code group_invitations}). The table has only
 * created_at and resolved_at, so this extends {@link BaseEntity}. Rows are never deleted; the single PENDING row
 * per group and recipient is enforced by the V17 partial unique index (PostgreSQL) and, in every case, by the
 * service under the group lock.
 */
@Entity
@Table(name = "group_invitations")
@EntityListeners(AuditingEntityListener.class)
public class GroupInvitation extends BaseEntity {

    @Column(name = "group_id", nullable = false, updatable = false)
    private Long groupId;

    @Column(name = "inviter_user_id", nullable = false, updatable = false)
    private Long inviterUserId;

    @Column(name = "recipient_user_id", nullable = false, updatable = false)
    private Long recipientUserId;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 16)
    private GroupInvitationStatus status;

    @CreatedDate
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "resolved_at")
    private Instant resolvedAt;

    protected GroupInvitation() {}

    /** A new PENDING invitation. */
    public GroupInvitation(Long groupId, Long inviterUserId, Long recipientUserId) {
        this.groupId = groupId;
        this.inviterUserId = inviterUserId;
        this.recipientUserId = recipientUserId;
        this.status = GroupInvitationStatus.PENDING;
    }

    public boolean isPending() {
        return status == GroupInvitationStatus.PENDING;
    }

    /** PENDING to a terminal state; the caller has already checked {@link #isPending()}. */
    public void resolve(GroupInvitationStatus terminal, Instant now) {
        this.status = terminal;
        this.resolvedAt = now;
    }

    public Long getGroupId() { return groupId; }
    public Long getInviterUserId() { return inviterUserId; }
    public Long getRecipientUserId() { return recipientUserId; }
    public GroupInvitationStatus getStatus() { return status; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getResolvedAt() { return resolvedAt; }
}
