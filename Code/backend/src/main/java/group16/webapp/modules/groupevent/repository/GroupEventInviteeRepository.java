package group16.webapp.modules.groupevent.repository;

import group16.webapp.modules.groupevent.api.InviteeStatus;
import group16.webapp.modules.groupevent.entity.GroupEventInvitee;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface GroupEventInviteeRepository extends JpaRepository<GroupEventInvitee, Long> {

    /** The invited users of an event, ascending: immutable data, read before any lock to find the owners to lock. */
    @Query("select i.userId from GroupEventInvitee i where i.eventId = :eventId order by i.userId")
    List<Long> findUserIdsByEventId(@Param("eventId") Long eventId);

    List<GroupEventInvitee> findByEventIdOrderByUserIdAsc(Long eventId);

    List<GroupEventInvitee> findByEventIdIn(Collection<Long> eventIds);

    Optional<GroupEventInvitee> findByEventIdAndUserId(Long eventId, Long userId);

    /** The invitee row of one user, locked FOR UPDATE (after the event row). */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select i from GroupEventInvitee i where i.eventId = :eventId and i.userId = :userId")
    Optional<GroupEventInvitee> findForUpdate(@Param("eventId") Long eventId, @Param("userId") Long userId);

    /** All invitee rows of an event, locked FOR UPDATE in user id order. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select i from GroupEventInvitee i where i.eventId = :eventId order by i.userId")
    List<GroupEventInvitee> findAllForUpdate(@Param("eventId") Long eventId);

    /** The caller's invitations that are not withdrawn, to events of groups they still belong to, newest first. */
    @Query(value = "select i from GroupEventInvitee i, GroupEvent e where i.eventId = e.id and i.userId = :userId "
            + "and i.response <> group16.webapp.modules.groupevent.api.InviteeStatus.WITHDRAWN "
            + "and e.groupId in :groupIds order by e.startAt desc, i.id desc",
            countQuery = "select count(i) from GroupEventInvitee i, GroupEvent e where i.eventId = e.id "
            + "and i.userId = :userId and i.response <> group16.webapp.modules.groupevent.api.InviteeStatus.WITHDRAWN "
            + "and e.groupId in :groupIds")
    Page<GroupEventInvitee> findInbox(@Param("userId") Long userId, @Param("groupIds") Collection<Long> groupIds,
                                      Pageable pageable);

    /**
     * PENDING or ACCEPTED invitations of the user to SCHEDULED events of the group that have not ended: the ones a
     * membership end withdraws.
     */
    @Query("select i from GroupEventInvitee i, GroupEvent e where i.eventId = e.id and e.groupId = :groupId "
            + "and i.userId = :userId and e.status = group16.webapp.modules.groupevent.api.GroupEventStatus.SCHEDULED "
            + "and e.endAt > :now and i.response in "
            + "(group16.webapp.modules.groupevent.api.InviteeStatus.PENDING, "
            + "group16.webapp.modules.groupevent.api.InviteeStatus.ACCEPTED)")
    List<GroupEventInvitee> findWithdrawable(@Param("groupId") Long groupId, @Param("userId") Long userId,
                                             @Param("now") Instant now);
}
