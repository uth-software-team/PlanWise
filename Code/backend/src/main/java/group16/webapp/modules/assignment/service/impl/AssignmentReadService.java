package group16.webapp.modules.assignment.service.impl;

import group16.webapp.modules.assignment.api.AssignmentReadApi;
import group16.webapp.modules.assignment.api.AssignmentStatus;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.assignment.repository.TaskAssignmentRepository;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.task.api.GroupTaskView;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskStatus;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

@Service
public class AssignmentReadService implements AssignmentReadApi {

    private static final Set<AssignmentStatus> EFFECTIVE = EnumSet.of(AssignmentStatus.PENDING, AssignmentStatus.ACCEPTED);

    private final TaskAssignmentRepository repository;

    private final ObjectProvider<TaskApi> taskApiProvider;
    private final ObjectProvider<ScheduleApi> scheduleApiProvider;

    /** Without the task and schedule modules (unit tests of {@link #effectiveAssignments}). */
    public AssignmentReadService(TaskAssignmentRepository repository) {
        this(repository, null, null);
    }

    @Autowired
    public AssignmentReadService(TaskAssignmentRepository repository, ObjectProvider<TaskApi> taskApiProvider,
                                 ObjectProvider<ScheduleApi> scheduleApiProvider) {
        this.repository = repository;
        this.taskApiProvider = taskApiProvider;
        this.scheduleApiProvider = scheduleApiProvider;
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<ReassignRequirement> reassignRequirement(Long groupId, Long taskId) {
        TaskApi taskApi = taskApiProvider == null ? null : taskApiProvider.getIfAvailable();
        ScheduleApi scheduleApi = scheduleApiProvider == null ? null : scheduleApiProvider.getIfAvailable();
        if (taskApi == null || scheduleApi == null || groupId == null || taskId == null) {
            return Optional.empty();
        }
        Optional<GroupTaskView> view = taskApi.groupTask(groupId, taskId);
        if (view.isEmpty() || view.get().status() == TaskStatus.COMPLETED || view.get().status() == TaskStatus.CANCELLED) {
            return Optional.empty();
        }
        // The same policy as POST /v1/assignments with taskId (ReassignPolicy), so the bounds never disagree.
        boolean required = ReassignPolicy.requiresRemaining(view.get().status(),
                repository.findByTaskIdInOrderByCreatedAtDescIdDesc(List.of(taskId)), scheduleApi);
        return Optional.of(new ReassignRequirement(required, 1, view.get().estimatedDurationMinutes()));
    }

    @Override
    @Transactional(readOnly = true)
    public Map<Long, EffectiveAssignment> effectiveAssignments(Collection<Long> taskIds) {
        if (taskIds == null || taskIds.isEmpty()) {
            return Map.of();
        }
        Map<Long, EffectiveAssignment> result = new HashMap<>();
        for (TaskAssignment a : repository.findByTaskIdInAndStatusIn(taskIds, EFFECTIVE)) {
            result.putIfAbsent(a.getTaskId(), new EffectiveAssignment(a.getAssigneeUserId(), a.getStatus()));
        }
        return result;
    }
}
