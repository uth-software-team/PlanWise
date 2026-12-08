package group16.webapp.modules.groupevent.repository;

import group16.webapp.modules.groupevent.entity.GroupEvent;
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

public interface GroupEventRepository extends JpaRepository<GroupEvent, Long> {

    /** The group of an event, read without loading it: a command finds the group, locks it, then loads the event. */
    @Query("select e.groupId from GroupEvent e where e.id = :id")
    Optional<Long> findGroupIdById(@Param("id") Long id);

    /** SELECT ... FOR UPDATE of one event row (taken after the group and owner locks). */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select e from GroupEvent e where e.id = :id")
    Optional<GroupEvent> findForUpdate(@Param("id") Long id);

    /**
     * SCHEDULED events of a group that have not ended, FOR UPDATE in id order (audit TGE-03: cancelled when the last
     * member leaves, with the group row already locked).
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select e from GroupEvent e where e.groupId = :groupId "
            + "and e.status = group16.webapp.modules.groupevent.api.GroupEventStatus.SCHEDULED "
            + "and e.endAt > :now order by e.id")
    List<GroupEvent> findOpenForUpdate(@Param("groupId") Long groupId, @Param("now") Instant now);

    /** The Leader's list: newest first, stable order. */
    Page<GroupEvent> findByGroupId(Long groupId, Pageable pageable);

    List<GroupEvent> findByIdIn(Collection<Long> ids);

    /**
     * Accepted, still SCHEDULED events of the user overlapping {@code [start, end)}, earliest first. The caller keeps
     * only the events of groups the user is still an ACTIVE member of.
     */
    @Query("select e from GroupEvent e, GroupEventInvitee i where i.eventId = e.id and i.userId = :userId "
            + "and i.response = group16.webapp.modules.groupevent.api.InviteeStatus.ACCEPTED "
            + "and e.status = group16.webapp.modules.groupevent.api.GroupEventStatus.SCHEDULED "
            + "and e.startAt < :end and e.endAt > :start order by e.startAt, e.id")
    List<GroupEvent> findReserved(@Param("userId") Long userId, @Param("start") Instant start,
                                  @Param("end") Instant end);
}
