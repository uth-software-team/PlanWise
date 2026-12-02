package group16.webapp.modules.group.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.group.dto.GroupTaskDetailResponse;
import group16.webapp.modules.group.dto.GroupTaskUpdateRequest;
import group16.webapp.modules.group.service.GroupTaskReadService;
import group16.webapp.modules.group.service.GroupTaskUpdateService;
import group16.webapp.modules.task.api.GroupTaskUpdateCommand;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Map;

/**
 * Delegates the command to {@link AssignmentApi#updateGroupTask}, which owns the lock order (group, assignment,
 * owner schedule lock, task) and the notification, then reads the detail back in the same transaction.
 */
@Service
public class GroupTaskUpdateServiceImpl implements GroupTaskUpdateService {

    private final AssignmentApi assignmentApi;
    private final GroupTaskReadService readService;

    public GroupTaskUpdateServiceImpl(AssignmentApi assignmentApi, GroupTaskReadService readService) {
        this.assignmentApi = assignmentApi;
        this.readService = readService;
    }

    @Override
    @Transactional
    public GroupTaskDetailResponse update(Long callerId, Long groupId, Long taskId, GroupTaskUpdateRequest request) {
        if (!request.isDeadlinePresent()) {
            throw new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(),
                    Map.of("deadline", "is required; send null to clear the deadline"));
        }
        assignmentApi.updateGroupTask(callerId, groupId, taskId, new GroupTaskUpdateCommand(
                request.getTaskVersion(),
                request.getTitle(),
                request.getDescription(),
                request.getDeadline(),
                request.getPriority(),
                request.getCategory(),
                request.getCategoryOtherLabel(),
                request.getEstimatedDurationMinutes(),
                request.getReferenceLinks()));
        return readService.getTask(callerId, groupId, taskId);
    }
}
