package group16.webapp.modules.assignment.repository;

import group16.webapp.modules.assignment.entity.AssignmentHistory;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

/** Append-only transition log (V18). Read by tests only until the History read API ships. */
public interface AssignmentHistoryRepository extends JpaRepository<AssignmentHistory, Long> {

    List<AssignmentHistory> findByAssignmentIdOrderBySeqAsc(Long assignmentId);
}
