package group16.webapp.modules.assignment.service.impl;

import group16.webapp.modules.assignment.api.AssignmentReadApi;
import group16.webapp.modules.assignment.api.AssignmentStatus;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.assignment.repository.TaskAssignmentRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

@Service
public class AssignmentReadService implements AssignmentReadApi {

    private static final Set<AssignmentStatus> EFFECTIVE = EnumSet.of(AssignmentStatus.PENDING, AssignmentStatus.ACCEPTED);

    private final TaskAssignmentRepository repository;

    public AssignmentReadService(TaskAssignmentRepository repository) {
        this.repository = repository;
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
