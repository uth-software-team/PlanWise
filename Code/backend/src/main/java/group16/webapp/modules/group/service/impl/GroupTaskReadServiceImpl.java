package group16.webapp.modules.group.service.impl;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.api.AssignmentReadApi;
import group16.webapp.modules.assignment.api.AssignmentReadApi.EffectiveAssignment;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.group.api.GroupAccessApi;
import group16.webapp.modules.group.dto.GroupTaskAssigneeResponse;
import group16.webapp.modules.group.dto.GroupTaskDetailResponse;
import group16.webapp.modules.group.dto.GroupTaskResponse;
import group16.webapp.modules.group.service.GroupTaskReadService;
import group16.webapp.modules.task.api.GroupTaskView;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskStatus;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Composes the Task and Assignment projections through their module APIs (the task module never calls assignment,
 * CG-10). The effective assignee is the PENDING/ACCEPTED assignment whose assignee is still an ACTIVE member
 * ({@link GroupAccessApi#memberIds}); otherwise {@code assignee} is null and the task stays visible.
 * Lookup cost per page: one task query, one assignment query, one {@code memberIds} query and at most one
 * {@code UserApi.findById} per distinct eligible assignee (at most {@code size} <= 100).
 */
@Service
public class GroupTaskReadServiceImpl implements GroupTaskReadService {

    private final GroupAccessApi groupAccessApi;
    private final TaskApi taskApi;
    private final AssignmentReadApi assignmentReadApi;
    private final UserApi userApi;

    public GroupTaskReadServiceImpl(GroupAccessApi groupAccessApi, TaskApi taskApi,
                                    AssignmentReadApi assignmentReadApi, UserApi userApi) {
        this.groupAccessApi = groupAccessApi;
        this.taskApi = taskApi;
        this.assignmentReadApi = assignmentReadApi;
        this.userApi = userApi;
    }

    @Override
    @Transactional(readOnly = true)
    public PageResponse<GroupTaskResponse> listTasks(Long callerId, Long groupId, TaskStatus status, int page, int size) {
        return listTasks(callerId, groupId, status, null, false, page, size);
    }

    @Override
    @Transactional(readOnly = true)
    public PageResponse<GroupTaskResponse> listTasks(Long callerId, Long groupId, TaskStatus status, Long parentTaskId,
                                                     boolean rootOnly, int page, int size) {
        requireActiveCaller(callerId);
        groupAccessApi.requireMember(groupId, callerId);
        if (parentTaskId != null && rootOnly) {
            throw new AppException(ErrorCode.INVALID_INPUT);
        }

        Page<GroupTaskView> tasks = taskApi.groupTasks(groupId, status, parentTaskId, rootOnly,
                PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "id")));
        Map<Long, GroupTaskAssigneeResponse> assignees = assigneesOf(groupId,
                tasks.getContent().stream().map(GroupTaskView::taskId).toList());
        return PageResponse.from(tasks.map(t -> new GroupTaskResponse(t.taskId(), t.title(), t.deadline(),
                t.priority(), t.status(), t.estimatedDurationMinutes(), assignees.get(t.taskId()), t.parentTaskId(),
                t.progress())));
    }

    @Override
    @Transactional(readOnly = true)
    public GroupTaskDetailResponse getTask(Long callerId, Long groupId, Long taskId) {
        requireActiveCaller(callerId);
        groupAccessApi.requireMember(groupId, callerId);

        GroupTaskView t = taskApi.groupTask(groupId, taskId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        GroupTaskAssigneeResponse assignee = assigneesOf(groupId, List.of(taskId)).get(taskId);
        // The reassign requirement is for the current LEADER only; other members get null.
        GroupTaskDetailResponse.Reassign reassign = groupAccessApi.activeLeaderId(groupId)
                .filter(callerId::equals)
                .flatMap(leader -> assignmentReadApi.reassignRequirement(groupId, taskId))
                .map(r -> new GroupTaskDetailResponse.Reassign(r.required(), r.remainingMinutesMin(),
                        r.remainingMinutesMax()))
                .orElse(null);
        return new GroupTaskDetailResponse(t.taskId(), t.title(), t.description(), t.deadline(), t.priority(),
                t.status(), t.estimatedDurationMinutes(), assignee, t.version(), t.category(),
                t.categoryOtherLabel(), t.referenceLinks(), reassign, t.parentTaskId(), t.progress());
    }

    private void requireActiveCaller(Long callerId) {
        userApi.findById(callerId)
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
    }

    /** Eligible assignee per task id; tasks without an eligible assignment are absent. */
    private Map<Long, GroupTaskAssigneeResponse> assigneesOf(Long groupId, List<Long> taskIds) {
        Map<Long, EffectiveAssignment> effective = assignmentReadApi.effectiveAssignments(taskIds);
        if (effective.isEmpty()) {
            return Map.of();
        }
        Set<Long> activeMembers = new HashSet<>(groupAccessApi.memberIds(groupId));
        Map<Long, String> names = new HashMap<>();
        Map<Long, GroupTaskAssigneeResponse> result = new HashMap<>();
        effective.forEach((taskId, a) -> {
            if (!activeMembers.contains(a.assigneeUserId())) {
                return;
            }
            String name = names.computeIfAbsent(a.assigneeUserId(),
                    id -> userApi.findById(id).map(UserSummary::fullName).orElse(null));
            if (name != null) {
                result.put(taskId, new GroupTaskAssigneeResponse(a.assigneeUserId(), name, a.status()));
            }
        });
        return result;
    }
}
