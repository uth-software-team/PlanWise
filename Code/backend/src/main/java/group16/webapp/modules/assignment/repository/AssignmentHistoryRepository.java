package group16.webapp.modules.assignment.repository;

import group16.webapp.modules.assignment.entity.AssignmentHistory;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

/** Append-only transition log (V18), read by the WP-6a history endpoints and the group dashboard. */
public interface AssignmentHistoryRepository extends JpaRepository<AssignmentHistory, Long> {

    List<AssignmentHistory> findByAssignmentIdOrderBySeqAsc(Long assignmentId);

    /** Everything that happened to one user's own assignments, whether or not the user is still in the group. */
    Page<AssignmentHistory> findByAssigneeUserId(Long assigneeUserId, Pageable pageable);

    /** Everything recorded for a group's tasks (current LEADER view). */
    Page<AssignmentHistory> findByGroupId(Long groupId, Pageable pageable);

    /**
     * Who completed the group's currently COMPLETED leaf tasks (Q6: a task with a non-deleted child is left out, as
     * in the group status counts): per task the latest TASK_COMPLETED/TASK_REOPENED event
     * decides, and only a TASK_COMPLETED event with a recorded actor attributes the completion. Rows are
     * {@code [actorUserId, count]}. Tasks without such evidence are not listed (the caller reports them as unknown).
     */
    @Query(nativeQuery = true, value = """
            SELECT h.actor_user_id, COUNT(*)
            FROM tasks t
            JOIN assignment_history h ON h.id = (
                SELECT MAX(h2.id) FROM assignment_history h2
                WHERE h2.task_id = t.id AND h2.event_type IN ('TASK_COMPLETED', 'TASK_REOPENED'))
            WHERE t.group_id = :groupId AND t.deleted_at IS NULL AND t.status = 'COMPLETED'
              AND NOT EXISTS (SELECT 1 FROM tasks c WHERE c.parent_task_id = t.id AND c.deleted_at IS NULL)
              AND h.event_type = 'TASK_COMPLETED' AND h.actor_user_id IS NOT NULL
            GROUP BY h.actor_user_id
            """)
    List<Object[]> completionsByActor(@Param("groupId") Long groupId);
}
