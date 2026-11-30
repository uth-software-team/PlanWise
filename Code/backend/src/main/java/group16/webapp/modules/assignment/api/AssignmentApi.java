package group16.webapp.modules.assignment.api;

import java.util.Set;

/**
 * Public contract of the assignment module for other modules. Deliberately minimal: the assignment module
 * calls TaskApi, so the task module must not call back into this module (CG-10). Implemented in AS-02.
 */
public interface AssignmentApi {

    /**
     * Ids of the tasks with an ACCEPTED assignment for this assignee (HC-08; used by SC-05b and SC-07), limited to
     * groups where the assignee is still an ACTIVE member (D18, read-time filter: no assignment row is changed).
     */
    Set<Long> acceptedTaskIds(Long userId);
}
