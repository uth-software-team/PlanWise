package group16.webapp.modules.assignment.service.impl;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.modules.assignment.dto.AssignmentHistoryItemResponse;
import group16.webapp.modules.assignment.entity.AssignmentHistory;
import group16.webapp.modules.assignment.repository.AssignmentHistoryRepository;
import group16.webapp.modules.assignment.service.AssignmentHistoryService;
import group16.webapp.modules.group.api.GroupAccessApi;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskSummary;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.Set;
import java.util.stream.Collectors;

@Service
public class AssignmentHistoryReadService implements AssignmentHistoryService {

    /** Newest first; a legacy row without a proven time goes last; the id makes the order total and stable. */
    private static final Sort ORDER = Sort.by(
            Sort.Order.desc("occurredAt").nullsLast(),
            Sort.Order.desc("id"));

    private final AssignmentHistoryRepository repository;
    private final TaskApi taskApi;
    private final GroupAccessApi groupAccessApi;

    public AssignmentHistoryReadService(AssignmentHistoryRepository repository, TaskApi taskApi,
                                        GroupAccessApi groupAccessApi) {
        this.repository = repository;
        this.taskApi = taskApi;
        this.groupAccessApi = groupAccessApi;
    }

    @Override
    @Transactional(readOnly = true)
    public PageResponse<AssignmentHistoryItemResponse> myHistory(Long callerId, int page, int size) {
        Page<AssignmentHistory> rows = repository.findByAssigneeUserId(callerId, PageRequest.of(page, size, ORDER));
        Set<Long> activeGroups = groupAccessApi.activeGroupIds(callerId);
        Set<Long> liveTasks = liveTaskIds(rows);
        return PageResponse.from(rows.map(h -> toItem(h, false,
                h.getGroupId() != null && activeGroups.contains(h.getGroupId()) && liveTasks.contains(h.getTaskId()))));
    }

    @Override
    @Transactional(readOnly = true)
    public PageResponse<AssignmentHistoryItemResponse> groupHistory(Long callerId, Long groupId, int page, int size) {
        groupAccessApi.requireLeader(groupId, callerId);
        Page<AssignmentHistory> rows = repository.findByGroupId(groupId, PageRequest.of(page, size, ORDER));
        Set<Long> liveTasks = liveTaskIds(rows);
        return PageResponse.from(rows.map(h -> toItem(h, true, liveTasks.contains(h.getTaskId()))));
    }

    /** Ids of the page's tasks that still exist (soft-deleted tasks cannot be opened). One query per page. */
    private Set<Long> liveTaskIds(Page<AssignmentHistory> rows) {
        Set<Long> taskIds = new HashSet<>();
        rows.forEach(h -> taskIds.add(h.getTaskId()));
        if (taskIds.isEmpty()) {
            return Set.of();
        }
        return taskApi.summaries(taskIds).stream().map(TaskSummary::taskId).collect(Collectors.toSet());
    }

    private static AssignmentHistoryItemResponse toItem(AssignmentHistory h, boolean leaderView, boolean canOpen) {
        return new AssignmentHistoryItemResponse(
                h.getId(), h.getAssignmentId(), h.getSeq(), h.getEventType(), h.getFromStatus(), h.getToStatus(),
                h.getTaskStatusBefore(), h.getTaskStatusAfter(), h.getOccurredAt(), h.getSource(),
                h.getTaskId(), h.getGroupId(), h.getTaskTitle(), h.getGroupName(), h.getTaskTitle() != null,
                actorType(h),
                leaderView ? h.getActorUserId() : null,
                leaderView ? h.getAssigneeUserId() : null,
                h.getReasonCode(), h.getReasonText(), h.getBudgetMinutes(), h.getCompletedMinutes(),
                h.getSessionMinutes(), canOpen);
    }

    private static String actorType(AssignmentHistory h) {
        if (h.getActorUserId() == null) {
            return "BACKFILL".equals(h.getSource()) ? "UNKNOWN" : "SYSTEM";
        }
        return h.getActorUserId().equals(h.getAssigneeUserId()) ? "ASSIGNEE" : "LEADER";
    }
}
