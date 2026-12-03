package group16.webapp.modules.schedule.repository;

import group16.webapp.modules.schedule.api.SessionStatus;
import group16.webapp.modules.schedule.domain.ScheduleSession;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface ScheduleSessionRepository extends JpaRepository<ScheduleSession, Long> {
    List<ScheduleSession> findByProposalIdOrderByStartAtAsc(Long proposalId);
    Optional<ScheduleSession> findByIdAndUserId(Long id, Long userId);
    List<ScheduleSession> findByUserIdAndStatusInAndStartAtLessThanAndEndAtGreaterThan(
            Long userId, Collection<SessionStatus> statuses, Instant endAt, Instant startAt);
    /** The user's sessions of the given tasks and statuses (remaining-duration check; never the whole history). */
    List<ScheduleSession> findByUserIdAndTaskIdInAndStatusIn(
            Long userId, Collection<Long> taskIds, Collection<SessionStatus> statuses);

    /** The owner's session with a PESSIMISTIC_WRITE lock (SELECT ... FOR UPDATE): last rank of the lock order. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from ScheduleSession s where s.id = :id and s.userId = :userId")
    Optional<ScheduleSession> findByIdAndUserIdForUpdate(@Param("id") Long id, @Param("userId") Long userId);

    /**
     * Scalar view used to discover a lock set before locking. It deliberately loads no entity: a managed entity
     * read before a lock would be returned stale by the locking query that follows.
     */
    interface SessionScope {
        Long getTaskId();

        Long getAssignmentId();

        Instant getEndAt();
    }

    @Query("select s.taskId as taskId, s.assignmentId as assignmentId, s.endAt as endAt "
            + "from ScheduleSession s where s.proposalId = :proposalId")
    List<SessionScope> findScopeByProposalId(@Param("proposalId") Long proposalId);

    @Query("select s.taskId as taskId, s.assignmentId as assignmentId, s.endAt as endAt "
            + "from ScheduleSession s where s.id = :id and s.userId = :userId")
    Optional<SessionScope> findScopeByIdAndUserId(@Param("id") Long id, @Param("userId") Long userId);

    /** The owner's sessions in {@code status} that end after {@code instant} (future and in progress), by start. */
    List<ScheduleSession> findByUserIdAndStatusAndEndAtGreaterThanOrderByStartAtAscIdAsc(
            Long userId, SessionStatus status, Instant instant);

    /**
     * The owner's PROPOSED sessions of a PROPOSED batch overlapping the half-open {@code [start, end)} (AI assistant
     * "today" summary). Both the session and its batch must belong to {@code userId}.
     */
    @Query("select count(s) from ScheduleSession s, ScheduleProposal p "
            + "where p.id = s.proposalId and s.userId = :userId and p.userId = :userId "
            + "and s.status = group16.webapp.modules.schedule.api.SessionStatus.PROPOSED "
            + "and p.status = group16.webapp.modules.schedule.api.ProposalStatus.PROPOSED "
            + "and s.startAt < :end and s.endAt > :start")
    long countActiveProposedOverlapping(@Param("userId") Long userId, @Param("start") Instant start,
                                        @Param("end") Instant end);

    /** Sessions generated for one assignment (exact provenance only) in the given statuses. */
    List<ScheduleSession> findByAssignmentIdAndStatusIn(Long assignmentId, Collection<SessionStatus> statuses);

    /** Sessions of one assignment in {@code status} that end after {@code instant} (future and in progress). */
    List<ScheduleSession> findByAssignmentIdAndStatusAndEndAtGreaterThan(
            Long assignmentId, SessionStatus status, Instant instant);

    /** Legacy rows only (assignment_id NULL): one owner's sessions of one task in {@code status} ending after. */
    List<ScheduleSession> findByUserIdAndTaskIdAndAssignmentIdIsNullAndStatusAndEndAtGreaterThan(
            Long userId, Long taskId, SessionStatus status, Instant instant);
}
