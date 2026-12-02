package group16.webapp.modules.task.repository;

import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.entity.TaskEntity;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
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

    /** Non-deleted group task (AS-03); personal tasks are excluded. */
    Optional<TaskEntity> findByIdAndGroupIdIsNotNullAndDeletedAtIsNull(Long id);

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

    /** Non-deleted tasks of one group, any status (WP-2b read list). */
    Page<TaskEntity> findByGroupIdAndDeletedAtIsNull(Long groupId, Pageable pageable);

    /** Same scope as above, one status; the filter applies before the page is cut (group dashboard drill-down). */
    Page<TaskEntity> findByGroupIdAndStatusAndDeletedAtIsNull(Long groupId, TaskStatus status, Pageable pageable);

    /** Non-deleted task scoped to both group and task id (WP-2b read detail). */
    Optional<TaskEntity> findByIdAndGroupIdAndDeletedAtIsNull(Long id, Long groupId);

    List<TaskEntity> findByIdInAndDeletedAtIsNull(Collection<Long> ids);

    List<TaskEntity> findByOwnerUserIdAndGroupIdIsNullAndDeletedAtIsNull(Long ownerUserId);

    /** Ids of a group's non-deleted tasks. */
    @Query("SELECT t.id FROM TaskEntity t WHERE t.groupId = :groupId AND t.deletedAt IS NULL")
    List<Long> findActiveIdsByGroupId(@Param("groupId") Long groupId);

    @Query("""
            SELECT t FROM TaskEntity t
            WHERE t.deletedAt IS NULL
              AND t.status IN :statuses
              AND ((t.ownerUserId = :userId AND t.groupId IS NULL)
                   OR (t.id IN :acceptedGroupTaskIds AND t.groupId IS NOT NULL))
            """)
    List<TaskEntity> findSchedulableWithGroupTasks(
            @Param("userId") Long userId,
            @Param("acceptedGroupTaskIds") Collection<Long> acceptedGroupTaskIds,
            @Param("statuses") Collection<TaskStatus> statuses);

    @Query("""
            SELECT t FROM TaskEntity t
            WHERE t.deletedAt IS NULL
              AND t.status IN :statuses
              AND t.ownerUserId = :userId
              AND t.groupId IS NULL
            """)
    List<TaskEntity> findPersonalSchedulable(
            @Param("userId") Long userId,
            @Param("statuses") Collection<TaskStatus> statuses);

    /** Non-deleted task of any kind with a PESSIMISTIC_READ lock (SELECT ... FOR SHARE): deadline reminder recheck. */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select t from TaskEntity t where t.id = :id and t.deletedAt is null")
    Optional<TaskEntity> findActiveForShare(@Param("id") Long id);

    /** Task count per status of a group's non-deleted tasks (group dashboard). */
    @Query("select t.status, count(t) from TaskEntity t where t.groupId = :groupId and t.deletedAt is null "
            + "group by t.status")
    List<Object[]> countByStatusForGroup(@Param("groupId") Long groupId);
}
