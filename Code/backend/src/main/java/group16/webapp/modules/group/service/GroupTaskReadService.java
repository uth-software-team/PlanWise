package group16.webapp.modules.group.service;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.modules.group.dto.GroupTaskDetailResponse;
import group16.webapp.modules.group.dto.GroupTaskResponse;

/**
 * Read-only group tasks (WP-2b). Both methods require the caller to be an ACTIVE member of the group: 401
 * UNAUTHENTICATED for an inactive caller, 404 RESOURCE_NOT_FOUND for a missing group, 403 FORBIDDEN for an outsider or
 * former member. {@link #getTask} then answers 404 for a missing, deleted, personal or other-group task.
 */
public interface GroupTaskReadService {

    /** Non-deleted tasks of the group (any status, assigned or not), newest id first. */
    PageResponse<GroupTaskResponse> listTasks(Long callerId, Long groupId, int page, int size);

    GroupTaskDetailResponse getTask(Long callerId, Long groupId, Long taskId);
}
