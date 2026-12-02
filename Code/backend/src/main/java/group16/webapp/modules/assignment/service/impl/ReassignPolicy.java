package group16.webapp.modules.assignment.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.task.api.TaskStatus;

import java.util.Collection;
import java.util.Map;

/**
 * The single policy of the reassignment budget (WP-4, P0-OP-05): a task with earlier progress needs
 * {@code remainingMinutes} between 1 and the task estimate; a task without it must not get one. The mutation
 * ({@code POST /v1/assignments} with {@code taskId}) validates with {@link #budget}, and the Leader-only
 * {@code reassign} requirement of the Group Task detail reports {@link #requiresRemaining} and the bounds, so the
 * two can never disagree.
 */
final class ReassignPolicy {

    private ReassignPolicy() {
    }

    /** Earlier progress: the task is IN_PROGRESS, or an earlier assignment has COMPLETED session minutes. */
    static boolean requiresRemaining(TaskStatus status, Collection<TaskAssignment> previous, ScheduleApi scheduleApi) {
        if (status != TaskStatus.TODO) {
            return true;
        }
        for (TaskAssignment p : previous) {
            if (scheduleApi.completedMinutes(p.getId()) > 0) {
                return true;
            }
        }
        return false;
    }

    /** The budget of the new assignment, or 400 INVALID_INPUT {@code fieldErrors.remainingMinutes}. */
    static Integer budget(boolean requiresRemaining, Integer remainingMinutes, int estimate) {
        if (requiresRemaining) {
            if (remainingMinutes == null || remainingMinutes < 1 || remainingMinutes > estimate) {
                throw new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(),
                        Map.of("remainingMinutes", "required for a task with earlier progress, "
                                + "between 1 and the task estimate"));
            }
            return remainingMinutes;
        }
        if (remainingMinutes != null) {
            throw new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(),
                    Map.of("remainingMinutes", "only valid for a task with earlier progress"));
        }
        return estimate;
    }
}
