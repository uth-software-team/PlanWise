package group16.webapp.modules.group.service;

import group16.webapp.modules.group.dto.GroupTaskDetailResponse;
import group16.webapp.modules.group.dto.GroupTaskUpdateRequest;

/**
 * Leader-only, versioned update of a Group Task (WP-5). 401 for an inactive caller, 404 for a missing group, 403 for
 * anyone but the current LEADER (a former LEADER and a member included), 404 for a task that is missing, deleted,
 * personal or of another group, 409 {@code DATA_CONFLICT} for a COMPLETED or CANCELLED task, 409
 * {@code STALE_VERSION} for an old {@code taskVersion}, 400 {@code INVALID_INPUT} with {@code fieldErrors}.
 */
public interface GroupTaskUpdateService {

    /** Returns the detail as the Leader reads it after the update (or unchanged, for a no-op). */
    GroupTaskDetailResponse update(Long callerId, Long groupId, Long taskId, GroupTaskUpdateRequest request);
}
