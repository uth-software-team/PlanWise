package group16.webapp.modules.task.repository;

import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.entity.TaskEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Lock;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface TaskRepository extends JpaRepository<TaskEntity, Long>, JpaSpecificationExecutor<TaskEntity> {

    /** Personal task of the owner only (D15): group tasks are excluded even when the caller is their owner. */
    Optional<TaskEntity> findByIdAndOwnerUserIdAndGroupIdIsNullAndDeletedAtIsNull(Long id, Long ownerUserId);

    Optional<TaskEntity> findByIdAndDeletedAtIsNull(Long id);

    /** Scalar group id of a non-deleted task (empty for a missing, deleted or personal task); loads no entity. */
    @Query("select t.groupId from TaskEntity t where t.id = :id and t.deletedAt is null")
    Optional<Long> findGroupIdByIdAndDeletedAtIsNull(@Param("id") Long id);

    /** Non-deleted group task with a PESSIMISTIC_WRITE lock (SELECT ... FOR UPDATE): rank 4 of the WP-3 lock order. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select t from TaskEntity t where t.id = :id and t.groupId is not null and t.deletedAt is null")
    Optional<TaskEntity> findGroupTaskForUpdate(@Param("id") Long id);

    /**
     * Bumps the version of a task whose row the caller holds FOR UPDATE, when only its links changed (no column of the
     * entity is dirty, so Hibernate would not increment the version). The caller refreshes the entity afterwards.
     */
    @org.springframework.data.jpa.repository.Modifying(flushAutomatically = true)
    @Query("update TaskEntity t set t.version = t.version + 1, t.updatedAt = :now where t.id = :id")
    int bumpVersion(@Param("id") Long id, @Param("now") java.time.Instant now);

    /** Non-deleted task scoped to both group and task id (WP-2b read detail). */
    Optional<TaskEntity> findByIdAndGroupIdAndDeletedAtIsNull(Long id, Long groupId);

    List<TaskEntity> findByIdInAndDeletedAtIsNull(Collection<Long> ids);

    List<TaskEntity> findByOwnerUserIdAndGroupIdIsNullAndDeletedAtIsNull(Long ownerUserId);

    /** Ids of a group's non-deleted tasks. */
    @Query("SELECT t.id FROM TaskEntity t WHERE t.groupId = :groupId AND t.deletedAt IS NULL")
    List<Long> findActiveIdsByGroupId(@Param("groupId") Long groupId);

    /**
     * Tasks Generate and manual scheduling may place. A parent (a task with at least one non-deleted child, Q10) is
     * never scheduled: its children carry the work (task hierarchy Q5).
     */
    @Query("""
            SELECT t FROM TaskEntity t
            WHERE t.deletedAt IS NULL
              AND t.status IN :statuses
              AND ((t.ownerUserId = :userId AND t.groupId IS NULL)
                   OR (t.id IN :acceptedGroupTaskIds AND t.groupId IS NOT NULL))
              AND NOT EXISTS (SELECT 1 FROM TaskEntity c WHERE c.parentTaskId = t.id AND c.deletedAt IS NULL)
            """)
    List<TaskEntity> findSchedulableWithGroupTasks(
            @Param("userId") Long userId,
            @Param("acceptedGroupTaskIds") Collection<Long> acceptedGroupTaskIds,
            @Param("statuses") Collection<TaskStatus> statuses);

    /** Personal tasks only; same parent exclusion as {@link #findSchedulableWithGroupTasks}. */
    @Query("""
            SELECT t FROM TaskEntity t
            WHERE t.deletedAt IS NULL
              AND t.status IN :statuses
              AND t.ownerUserId = :userId
              AND t.groupId IS NULL
              AND NOT EXISTS (SELECT 1 FROM TaskEntity c WHERE c.parentTaskId = t.id AND c.deletedAt IS NULL)
            """)
    List<TaskEntity> findPersonalSchedulable(
            @Param("userId") Long userId,
            @Param("statuses") Collection<TaskStatus> statuses);

    /** Non-deleted task of any kind with a PESSIMISTIC_READ lock (SELECT ... FOR SHARE): deadline reminder recheck. */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select t from TaskEntity t where t.id = :id and t.deletedAt is null")
    Optional<TaskEntity> findActiveForShare(@Param("id") Long id);

    /**
     * Task count per status of a group's non-deleted leaf tasks (group dashboard). A task with a live child is a
     * parent (Q10) and is left out, so a parent and its children are not counted twice (Q6).
     */
    @Query("select t.status, count(t) from TaskEntity t where t.groupId = :groupId and t.deletedAt is null "
            + "and not exists (select 1 from TaskEntity c where c.parentTaskId = t.id and c.deletedAt is null) "
            + "group by t.status")
    List<Object[]> countByStatusForGroup(@Param("groupId") Long groupId);

    // ------------------------------------------------------------------------------------ task hierarchy (V24)

    /**
     * Non-deleted direct children of one task: a task is a parent while this is above zero (Q10). Written in JPQL on
     * purpose: a derived query would turn a null argument into {@code parent_task_id IS NULL} and count every live root
     * task; here {@code = null} matches nothing, so null gives 0.
     */
    @Query("select count(t) from TaskEntity t where t.parentTaskId = :parentTaskId and t.deletedAt is null")
    long countLiveChildren(@Param("parentTaskId") Long parentTaskId);

    /**
     * The given ids that have at least one non-deleted child, i.e. the parents among them (Q10). One bind parameter
     * per id: pass a bounded list (see {@link #childStats}); {@code TaskService.parentTaskIds} splits large sets.
     */
    @Query("select distinct t.parentTaskId from TaskEntity t where t.parentTaskId in :ids and t.deletedAt is null")
    List<Long> findParentIdsAmong(@Param("ids") Collection<Long> ids);

    /**
     * Non-deleted direct children of each given parent, counted in one query: all of them, the COMPLETED ones and the
     * CANCELLED ones. Parents without a live child are absent. Progress and completion eligibility are derived from
     * these numbers at read time (never stored). Every id becomes one bind parameter of a single statement, and the
     * PostgreSQL driver rejects a statement above 65535 parameters (protocol limit): pass a bounded list (e.g. one page of tasks),
     * never every task of a user or group.
     */
    @Query("""
            select t.parentTaskId as parentTaskId,
                   count(t) as total,
                   sum(case when t.status = group16.webapp.modules.task.api.TaskStatus.COMPLETED then 1 else 0 end)
                       as completed,
                   sum(case when t.status = group16.webapp.modules.task.api.TaskStatus.CANCELLED then 1 else 0 end)
                       as cancelled
            from TaskEntity t
            where t.parentTaskId in :parentIds and t.deletedAt is null
            group by t.parentTaskId
            """)
    List<ChildStats> childStats(@Param("parentIds") Collection<Long> parentIds);

    /**
     * Status and scope of a non-deleted task, read as scalars straight from the database: unlike an entity query it
     * never returns a stale copy already managed in the persistence context (hierarchy guards, PR-T01 review).
     */
    @Query("""
            select t.id as id, t.status as status, t.ownerUserId as ownerUserId, t.groupId as groupId
            from TaskEntity t where t.id = :id and t.deletedAt is null
            """)
    Optional<LiveTaskState> findLiveState(@Param("id") Long id);

    /** {@link #findLiveState} for several ids; deleted or missing ids are absent. Pass a bounded list. */
    @Query("""
            select t.id as id, t.status as status, t.ownerUserId as ownerUserId, t.groupId as groupId
            from TaskEntity t where t.id in :ids and t.deletedAt is null
            """)
    List<LiveTaskState> findLiveStates(@Param("ids") Collection<Long> ids);

    /** One row of {@link #findLiveState}. */
    interface LiveTaskState {
        Long getId();

        TaskStatus getStatus();

        Long getOwnerUserId();

        Long getGroupId();
    }

    /** One row of {@link #childStats}. */
    interface ChildStats {
        Long getParentTaskId();

        Long getTotal();

        Long getCompleted();

        Long getCancelled();
    }

    /**
     * Ancestor ids of a task, nearest first, following {@code parent_task_id} at most {@code maxSteps} times. Deleted
     * ancestors are included (the caller decides). Bounded, so it stops even on cyclic data: a caller that needs the
     * full chain passes one step more than the depth limit and treats a result of that length as a broken invariant,
     * never as a truncated chain. Below that length the chain is complete, but it can still be too deep: the caller
     * checks the depth itself (level = ancestors + 1, at most {@code TaskLimits.HIERARCHY_MAX_DEPTH}; e.g. a 65-level
     * chain returns 64 ancestors). Empty for a root or a missing task; the task itself may be deleted.
     */
    @Query(nativeQuery = true, value = """
            WITH RECURSIVE chain (id, parent_task_id, steps) AS (
                SELECT t.id, t.parent_task_id, 0 FROM tasks t WHERE t.id = :taskId
                UNION ALL
                SELECT p.id, p.parent_task_id, c.steps + 1
                FROM tasks p JOIN chain c ON p.id = c.parent_task_id
                WHERE c.steps < :maxSteps
            )
            SELECT id FROM chain WHERE steps > 0 ORDER BY steps
            """)
    List<Long> findAncestorIds(@Param("taskId") Long taskId, @Param("maxSteps") int maxSteps);

    /**
     * Height of the live subtree below a task: 0 for a task without non-deleted children, 1 with children only, and
     * so on, counting at most {@code maxSteps} levels (bounded like {@link #findAncestorIds}). Deleted children and
     * everything below them are left out. Null only for a task id that does not exist: the given task itself is not
     * checked for {@code deleted_at}, so a soft-deleted task still gets a height; the caller checks deletion. As with
     * {@link #findAncestorIds}, the caller checks the depth limit itself (level of the task + height at most
     * {@code TaskLimits.HIERARCHY_MAX_DEPTH}); a result equal to {@code maxSteps} means a too deep or cyclic subtree.
     */
    @Query(nativeQuery = true, value = """
            WITH RECURSIVE subtree (id, steps) AS (
                SELECT t.id, 0 FROM tasks t WHERE t.id = :taskId
                UNION ALL
                SELECT c.id, s.steps + 1
                FROM tasks c JOIN subtree s ON c.parent_task_id = s.id
                WHERE c.deleted_at IS NULL AND s.steps < :maxSteps
            )
            SELECT MAX(steps) FROM subtree
            """)
    Integer findSubtreeHeight(@Param("taskId") Long taskId, @Param("maxSteps") int maxSteps);
}
