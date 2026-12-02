package group16.webapp.modules.assignment.repository;

import group16.webapp.modules.assignment.api.AssignmentStatus;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

/**
 * Transitions are conditional updates: they only change a row that is still in the expected status, so a stale
 * transition updates 0 rows (409 DATA_CONFLICT in the service). Bulk updates bypass JPA auditing, so they set
 * {@code updatedAt} themselves.
 */
public interface TaskAssignmentRepository extends JpaRepository<TaskAssignment, Long> {

    /**
     * Loads the assignment with a PESSIMISTIC_WRITE lock (SELECT ... FOR UPDATE). A conditional transition of the
     * same row (revoke, accept, decline) waits until the holder commits, then re-checks its status (AS-03).
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select a from TaskAssignment a where a.id = :id")
    Optional<TaskAssignment> findByIdForUpdate(@Param("id") Long id);

    /**
     * Loads the assignment with a PESSIMISTIC_READ lock (SELECT ... FOR SHARE): it conflicts with
     * {@link #findByIdForUpdate} but not with itself. Confirm uses it to keep eligibility stable (WP-3).
     */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select a from TaskAssignment a where a.id = :id")
    Optional<TaskAssignment> findByIdForShare(@Param("id") Long id);

    /** The PENDING/ACCEPTED assignment of a task with a PESSIMISTIC_WRITE lock; at most one row (BR-04). */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select a from TaskAssignment a where a.taskId = :taskId
              and a.status in (group16.webapp.modules.assignment.api.AssignmentStatus.PENDING,
                               group16.webapp.modules.assignment.api.AssignmentStatus.ACCEPTED)
            """)
    Optional<TaskAssignment> findActiveByTaskIdForUpdate(@Param("taskId") Long taskId);

    /** Unlocked read of the ids of an assignee's PENDING/ACCEPTED assignments among the given tasks, id ascending. */
    @Query("""
            select a.id from TaskAssignment a
            where a.taskId in :taskIds and a.assigneeUserId = :assigneeUserId
              and a.status in (group16.webapp.modules.assignment.api.AssignmentStatus.PENDING,
                               group16.webapp.modules.assignment.api.AssignmentStatus.ACCEPTED)
            order by a.id asc
            """)
    List<Long> findActiveIdsByTasksAndAssignee(@Param("taskIds") Collection<Long> taskIds,
                                               @Param("assigneeUserId") Long assigneeUserId);

    /** Scalar task id of an assignment (discovery before locking; loads no entity). */
    @Query("select a.taskId from TaskAssignment a where a.id = :id")
    Optional<Long> findTaskIdById(@Param("id") Long id);

    /** Scalar id of the PENDING/ACCEPTED assignment of a task (discovery before locking; loads no entity). */
    @Query("""
            select a.id from TaskAssignment a where a.taskId = :taskId
              and a.status in (group16.webapp.modules.assignment.api.AssignmentStatus.PENDING,
                               group16.webapp.modules.assignment.api.AssignmentStatus.ACCEPTED)
            """)
    Optional<Long> findActiveIdByTaskId(@Param("taskId") Long taskId);

    /** Every assignment row (any status) of one assignee for one task: legacy scope check. */
    long countByTaskIdAndAssigneeUserId(Long taskId, Long assigneeUserId);

    /** The assignee's ACCEPTED, non-ambiguous assignments (candidate eligible assignments). */
    @Query("""
            select a from TaskAssignment a where a.assigneeUserId = :userId and a.legacyAmbiguous = false
              and a.status = group16.webapp.modules.assignment.api.AssignmentStatus.ACCEPTED
            """)
    List<TaskAssignment> findAcceptedCandidates(@Param("userId") Long userId);

    boolean existsByTaskIdAndStatusIn(Long taskId, Collection<AssignmentStatus> statuses);

    List<TaskAssignment> findByAssigneeUserIdOrderByCreatedAtDescIdDesc(Long assigneeUserId);

    List<TaskAssignment> findByAssigneeUserIdAndStatusOrderByCreatedAtDescIdDesc(
            Long assigneeUserId, AssignmentStatus status);

    List<TaskAssignment> findByTaskIdInOrderByCreatedAtDescIdDesc(Collection<Long> taskIds);

    List<TaskAssignment> findByTaskIdInAndStatusOrderByCreatedAtDescIdDesc(
            Collection<Long> taskIds, AssignmentStatus status);

    /** Effective (PENDING/ACCEPTED) assignments of the given tasks; one query for a whole page (WP-2b). */
    List<TaskAssignment> findByTaskIdInAndStatusIn(Collection<Long> taskIds, Collection<AssignmentStatus> statuses);

    @Query("""
            SELECT a.taskId FROM TaskAssignment a
            WHERE a.assigneeUserId = :userId
              AND a.status = group16.webapp.modules.assignment.api.AssignmentStatus.ACCEPTED
            """)
    List<Long> findAcceptedTaskIds(@Param("userId") Long userId);

    /** PENDING -> ACCEPTED by the assignee; sets respondedAt. */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("""
            UPDATE TaskAssignment a
            SET a.status = group16.webapp.modules.assignment.api.AssignmentStatus.ACCEPTED,
                a.respondedAt = :now, a.updatedAt = :now
            WHERE a.id = :id AND a.assigneeUserId = :userId
              AND a.status = group16.webapp.modules.assignment.api.AssignmentStatus.PENDING
            """)
    int accept(@Param("id") Long id, @Param("userId") Long userId, @Param("now") Instant now);

    /** PENDING -> DECLINED by the assignee with a reason (BR-05); sets respondedAt. */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("""
            UPDATE TaskAssignment a
            SET a.status = group16.webapp.modules.assignment.api.AssignmentStatus.DECLINED,
                a.declineReason = :reason, a.respondedAt = :now, a.updatedAt = :now
            WHERE a.id = :id AND a.assigneeUserId = :userId
              AND a.status = group16.webapp.modules.assignment.api.AssignmentStatus.PENDING
            """)
    int decline(@Param("id") Long id, @Param("userId") Long userId, @Param("reason") String reason,
                @Param("now") Instant now);

    /** PENDING/ACCEPTED -> REVOKED; respondedAt keeps its value, including NULL (TV1 decision 2026-11-19). */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("""
            UPDATE TaskAssignment a
            SET a.status = group16.webapp.modules.assignment.api.AssignmentStatus.REVOKED, a.updatedAt = :now
            WHERE a.id = :id
              AND a.status IN (group16.webapp.modules.assignment.api.AssignmentStatus.PENDING,
                               group16.webapp.modules.assignment.api.AssignmentStatus.ACCEPTED)
            """)
    int revoke(@Param("id") Long id, @Param("now") Instant now);

    /**
     * Current workload of a group: PENDING/ACCEPTED assignments of open (TODO/IN_PROGRESS), non-deleted tasks whose
     * assignee is still an ACTIVE member admitted no later than the assignment and which are not legacy-ambiguous
     * (the same eligibility as {@code AssignmentApi.acceptedTaskIds}). Rows are {@code [assigneeUserId, status, count]}.
     */
    @Query(nativeQuery = true, value = """
            SELECT a.assignee_user_id, a.status, COUNT(*)
            FROM task_assignments a
            JOIN tasks t ON t.id = a.task_id
            JOIN group_members gm ON gm.group_id = t.group_id AND gm.user_id = a.assignee_user_id
                                 AND gm.status = 'ACTIVE' AND gm.joined_at <= a.created_at
            WHERE t.group_id = :groupId AND t.deleted_at IS NULL AND t.status IN ('TODO', 'IN_PROGRESS')
              AND a.status IN ('PENDING', 'ACCEPTED') AND a.legacy_ambiguous = FALSE
            GROUP BY a.assignee_user_id, a.status
            """)
    List<Object[]> workloadByAssignee(@Param("groupId") Long groupId);
}
