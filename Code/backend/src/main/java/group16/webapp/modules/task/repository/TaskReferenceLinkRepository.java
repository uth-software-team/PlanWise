package group16.webapp.modules.task.repository;

import group16.webapp.modules.task.entity.TaskReferenceLink;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;

public interface TaskReferenceLinkRepository extends JpaRepository<TaskReferenceLink, Long> {

    List<TaskReferenceLink> findByTaskIdOrderByPositionAsc(Long taskId);

    List<TaskReferenceLink> findByTaskIdInOrderByTaskIdAscPositionAsc(Collection<Long> taskIds);

    /** Removes the links of one task; the caller holds the task row lock and inserts the new set right after. */
    @Modifying(flushAutomatically = true)
    @Query("delete from TaskReferenceLink l where l.taskId = :taskId")
    int deleteAllByTaskId(@Param("taskId") Long taskId);
}
