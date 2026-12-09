package group16.webapp.modules.group.service;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.modules.group.dto.GroupTaskDetailResponse;
import group16.webapp.modules.group.dto.GroupTaskResponse;
import group16.webapp.modules.task.api.TaskStatus;

/**
 * Read-only group tasks (WP-2b). Both methods require the caller to be an ACTIVE member of the group: 401
 * UNAUTHENTICATED for an inactive caller, 404 RESOURCE_NOT_FOUND for a missing group, 403 FORBIDDEN for an outsider or
 * former member. {@link #getTask} then answers 404 for a missing, deleted, personal or other-group task.
 */
public interface GroupTaskReadService {

    /**
     * Non-deleted tasks of the group (assigned or not), newest id first. A null {@code status} lists every status
     * (the dashboard Total, cancelled included); otherwise only that status, filtered before pagination.
     */
    PageResponse<GroupTaskResponse> listTasks(Long callerId, Long groupId, TaskStatus status, int page, int size);

    /**
     * {@link #listTasks(Long, Long, TaskStatus, int, int)} with the task hierarchy filters (PR-T04): {@code
     * parentTaskId} = the direct children of that task (a task of another group matches nothing: empty page),
     * {@code rootOnly} = tasks without a parent; both together are 400 INVALID_INPUT.
     */
    PageResponse<GroupTaskResponse> listTasks(Long callerId, Long groupId, TaskStatus status, Long parentTaskId,
                                              boolean rootOnly, int page, int size);

    GroupTaskDetailResponse getTask(Long callerId, Long groupId, Long taskId);
}
