package group16.webapp.modules.assignment.service;

import group16.webapp.modules.assignment.api.AssignmentStatus;
import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.dto.AssignmentDestinationResponse;
import group16.webapp.modules.assignment.dto.AssignmentReopenRequest;
import group16.webapp.modules.assignment.dto.AssignmentResponse;
import group16.webapp.modules.assignment.dto.AssignmentTaskStatusRequest;
import group16.webapp.modules.assignment.dto.AssignmentTaskSummary;

import java.util.List;

/**
 * UC-03 task assignment (AS-01, AS-02) and the WP-4 lifecycle commands. Rights are checked on every call (D16),
 * never from stored data. Lock order of every command (WP-3, replaces the D17 order): group, then assignment,
 * then the owner schedule lock (WP-5), then the owner's proposal, then the session rows, then the task row.
 */
public interface AssignmentService {

    List<AssignmentResponse> list(Long callerId, AssignmentStatus status, Long groupId);

    /**
     * The group and task of an assignment, for the current LEADER of the task's actual group (resolves the
     * TASK_ASSIGNMENT notification reference). 404 for a missing assignment or deleted task, 403 for anyone else,
     * a former LEADER included.
     */
    AssignmentDestinationResponse destination(Long callerId, Long assignmentId);

    /** First assignment ({@code newTask}) or reassignment ({@code taskId}, optional {@code remainingMinutes}). */
    AssignmentResponse create(Long callerId, AssignmentCreateRequest request);

    /** PENDING -> ACCEPTED if {@code taskVersion} (the version the assignee viewed) is still the task's version. */
    AssignmentResponse accept(Long callerId, Long assignmentId, Integer taskVersion);

    AssignmentResponse decline(Long callerId, Long assignmentId, String reason);

    /** LEADER: ends the assignment with a nonblank reason; the task stays available for reassignment. */
    AssignmentResponse revoke(Long callerId, Long assignmentId, String reason);

    /**
     * AS-03 (D17, changed by WP-4): the assignee of an ACCEPTED, eligible assignment moves the task between TODO and
     * IN_PROGRESS, or completes it (COMPLETED). A COMPLETED task is reopened only by the LEADER ({@link #reopen}).
     */
    AssignmentResponse changeTaskStatus(Long callerId, Long assignmentId, AssignmentTaskStatusRequest request);

    /** LEADER: COMPLETED -> TODO with a nonblank reason, while the assignment is still ACCEPTED and eligible. */
    AssignmentResponse reopen(Long callerId, Long assignmentId, AssignmentReopenRequest request);

    /**
     * LEADER of the task's actual group: TODO/IN_PROGRESS -> CANCELLED with a nonblank reason; ends the effective
     * assignment, if any. Returns the task as it is afterwards.
     */
    AssignmentTaskSummary cancelTask(Long callerId, Long taskId, AssignmentReopenRequest request);

    /**
     * Audit TGE-04 (TV1 2026-12-08), LEADER of the task's actual group: COMPLETED -> TODO with a nonblank reason when
     * no eligible assignment is in effect (for example the assignee left after completing it). The task is then
     * unassigned and can be reassigned. Returns the task as it is afterwards.
     */
    AssignmentTaskSummary reopenTask(Long callerId, Long taskId, AssignmentReopenRequest request);
}
