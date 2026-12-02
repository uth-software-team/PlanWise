package group16.webapp.modules.assignment.service;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.modules.assignment.dto.AssignmentHistoryItemResponse;

/**
 * WP-6a reads of {@code assignment_history}. Both lists are paged in a stable order: {@code occurred_at} newest
 * first (rows without a proven time last), then {@code id} descending.
 */
public interface AssignmentHistoryService {

    /**
     * Every transition of the caller's own assignments, including those of groups the caller has left. Another
     * user's assignments never appear; no live group access is granted.
     */
    PageResponse<AssignmentHistoryItemResponse> myHistory(Long callerId, int page, int size);

    /**
     * Every transition recorded for the group's tasks. Only the current ACTIVE LEADER: 404 for a missing group, 403
     * for anyone else (a former Leader, a member, a former member, an outsider).
     */
    PageResponse<AssignmentHistoryItemResponse> groupHistory(Long callerId, Long groupId, int page, int size);
}
