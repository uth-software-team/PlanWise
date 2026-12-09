package group16.webapp.modules.task.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.task.api.TaskLimits;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.entity.TaskEntity;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.modules.task.repository.TaskRepository.ChildStats;
import group16.webapp.modules.task.repository.TaskRepository.LiveTaskState;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Domain rules of the task hierarchy (D19, design v4, PR-T01), used only inside the task module.
 * <p>
 * A task is a parent while it has at least one non-deleted child (Q10). Progress and completion eligibility are
 * derived from the direct children at read time and never stored. A COMPLETED or CANCELLED parent freezes its direct
 * children (Q11): no status change, delete or move in or out. Every rule is a no-op for a task without parent and
 * children, so existing flat tasks behave as before.
 * <p>
 * The callers hold the locks: personal tasks run under the owner schedule lock (all tasks of one tree share the
 * owner). For group tasks only the row lock of the changed task is held, and the AS-03 complete and the assignment
 * reopen both lock the group FOR SHARE, so completing a parent and reopening its child do not exclude each other.
 * Parent and ancestor status and scope are read as scalars ({@code findLiveState}), never from a possibly stale
 * managed entity. The personal guarantee needs the schedule module's {@code TaskScheduleImpactListener} (it owns the
 * owner lock); it is always wired in the application, and a context without it has no such serialization.
 * Safe only while no group task has a child: <b>the PR that first lets a group task get a child (PR-T04) must add
 * the A′ lock in the same PR</b> (group FOR UPDATE for a parent's confirmation, then recheck), with a PostgreSQL race
 * test.
 */
@Service
public class TaskHierarchyService {

    /** One step more than the depth limit: a result of this length is a broken chain, never a truncated one. */
    static final int READ_STEPS = TaskLimits.HIERARCHY_MAX_DEPTH + 1;

    private static final Set<TaskStatus> FREEZING = Set.of(TaskStatus.COMPLETED, TaskStatus.CANCELLED);

    private static final Logger log = LoggerFactory.getLogger(TaskHierarchyService.class);

    private final TaskRepository taskRepository;

    public TaskHierarchyService(TaskRepository taskRepository) {
        this.taskRepository = taskRepository;
    }

    /**
     * Progress of a parent from its live direct children. {@code percent} = completed / (total - cancelled), rounded
     * down; null when every child is CANCELLED (Q2). {@code completionEligible} = no open child and at least one
     * COMPLETED child (Q1, Q2).
     */
    public record Progress(int total, int completed, int cancelled, Integer percent, boolean completionEligible) {

        static Progress of(long total, long completed, long cancelled) {
            long counted = total - cancelled;
            Integer percent = counted == 0 ? null : (int) (completed * 100 / counted);
            boolean eligible = total > 0 && completed + cancelled == total && completed > 0;
            return new Progress((int) total, (int) completed, (int) cancelled, percent, eligible);
        }

        int open() {
            return total - completed - cancelled;
        }
    }

    /** Progress per given task id; a task without live children (a leaf) is absent. Pass a bounded list. */
    public Map<Long, Progress> progressOf(Collection<Long> taskIds) {
        if (taskIds == null || taskIds.isEmpty()) {
            return Map.of();
        }
        Map<Long, Progress> result = new HashMap<>();
        for (ChildStats s : taskRepository.childStats(taskIds)) {
            result.put(s.getParentTaskId(), Progress.of(s.getTotal(), s.getCompleted(), s.getCancelled()));
        }
        return result;
    }

    /** Whether the task has at least one non-deleted child (Q10). */
    public boolean isParent(Long taskId) {
        return taskRepository.countLiveChildren(taskId) > 0;
    }

    /**
     * Guard of every status change of a task (personal or group), called under the caller's lock before the write.
     * Same status again is not a change. Order: frozen by its parent, then the parent's own completion rules.
     */
    public void checkStatusChange(TaskEntity task, TaskStatus to) {
        if (task.getStatus() == to) {
            return;
        }
        requireParentNotFrozen(task, false);
        if (to != TaskStatus.COMPLETED && to != TaskStatus.CANCELLED) {
            return;
        }
        Progress progress = progressOf(List.of(task.getId())).get(task.getId());
        if (progress == null) {
            return;
        }
        if (to == TaskStatus.COMPLETED && !progress.completionEligible()) {
            throw new AppException(ErrorCode.PARENT_NOT_ELIGIBLE);
        }
        if (to == TaskStatus.CANCELLED && progress.open() > 0) {
            throw new AppException(ErrorCode.TASK_HAS_OPEN_CHILDREN);
        }
    }

    /** Guard of a (soft) delete: only a leaf whose parent is not frozen can be deleted (Q9, Q11). */
    public void checkDelete(TaskEntity task) {
        if (isParent(task.getId())) {
            throw new AppException(ErrorCode.TASK_HAS_CHILDREN);
        }
        // Deleting a leaf is one of the two repairs of a broken parent link (the other is a move to root).
        requireParentNotFrozen(task, true);
    }

    /**
     * Guard of creating a task with the given scope (owner, group id or null) under {@code parentId}. An unknown,
     * deleted or out-of-scope parent is 404 (no existence leak); then frozen and depth. A null parent (a new root) is
     * always allowed. Called by the personal create (PR-T03) under the owner lock.
     */
    public void checkNewParent(Long ownerUserId, Long groupId, Long parentId) {
        if (parentId == null) {
            return; // a new root
        }
        requirePersonalUntilGroupLock(groupId);
        LiveTaskState parent = requireParentInScope(ownerUserId, groupId, parentId);
        requireNotFrozen(parent);
        List<Long> parentAncestors = ancestorsOf(parent);
        // The parent is at level ancestors + 1, the new child one below it.
        if (parentAncestors.size() + 2 > TaskLimits.HIERARCHY_MAX_DEPTH) {
            throw new AppException(ErrorCode.HIERARCHY_DEPTH_EXCEEDED);
        }
    }

    /**
     * Guard of moving {@code task} under {@code newParentId} (null = make it a root). Keeping the current parent is
     * not a move. Otherwise the old and the new parent must not be frozen, the new parent must be in scope and outside
     * the task's own subtree, and the deepest task of the moved subtree must stay within the depth limit. Called by
     * the personal move (PR-T03) under the owner lock.
     */
    public void checkMove(TaskEntity task, Long newParentId) {
        if (Objects.equals(newParentId, task.getParentTaskId())) {
            return;
        }
        requirePersonalUntilGroupLock(task.getGroupId());
        // A move to root is one of the two repairs of a broken parent link (the other is deleting a leaf).
        requireParentNotFrozen(task, newParentId == null);
        if (newParentId == null) {
            return;
        }
        if (newParentId.equals(task.getId())) {
            throw new AppException(ErrorCode.HIERARCHY_CYCLE);
        }
        LiveTaskState parent = requireParentInScope(task.getOwnerUserId(), task.getGroupId(), newParentId);
        requireNotFrozen(parent);
        List<Long> parentAncestors = ancestorsOf(parent);
        if (parentAncestors.contains(task.getId())) {
            // The requested parent is inside the task's own subtree.
            throw new AppException(ErrorCode.HIERARCHY_CYCLE);
        }
        Integer height = taskRepository.findSubtreeHeight(task.getId(), READ_STEPS);
        // A live task is at level 1 or deeper, so a stored height of 64 or more already breaks the limit.
        if (height == null || height >= TaskLimits.HIERARCHY_MAX_DEPTH) {
            throw broken("Task {} has a missing, cyclic or too deep subtree (height {})", task.getId(), height);
        }
        // New level of the task = parent level + 1 = ancestors + 2; its deepest descendant is height levels below.
        if (parentAncestors.size() + 2 + height > TaskLimits.HIERARCHY_MAX_DEPTH) {
            throw new AppException(ErrorCode.HIERARCHY_DEPTH_EXCEEDED);
        }
    }

    /** Id and title of one ancestor. */
    public record Ancestor(Long id, String title) {
    }

    /**
     * Ancestors of a task for display (PR-T03), nearest first. A read never fails on broken stored data: the chain
     * stops before the first repeated, missing, deleted or out-of-scope ancestor, and that is logged (ids only), so the
     * task stays readable and can be repaired (move to root, delete of a leaf).
     */
    public List<Ancestor> ancestorsForDisplay(TaskEntity task) {
        if (task.getParentTaskId() == null) {
            return List.of();
        }
        List<Long> ids = taskRepository.findAncestorIds(task.getId(), READ_STEPS);
        if (ids.isEmpty()) {
            log.warn("Task {} has a broken ancestor chain at {}; no ancestor shown", task.getId(),
                    task.getParentTaskId());
            return List.of();
        }
        Map<Long, TaskEntity> live = new HashMap<>();
        for (TaskEntity a : taskRepository.findByIdInAndDeletedAtIsNull(ids)) {
            live.put(a.getId(), a);
        }
        List<Ancestor> result = new ArrayList<>();
        Set<Long> seen = new HashSet<>();
        seen.add(task.getId());
        for (Long id : ids) {
            TaskEntity a = live.get(id);
            if (!seen.add(id) || a == null || !sameScope(a.getOwnerUserId(), a.getGroupId(),
                    task.getOwnerUserId(), task.getGroupId()) || result.size() >= TaskLimits.HIERARCHY_MAX_DEPTH - 1) {
                log.warn("Task {} has a broken ancestor chain at {}; ancestors shown up to it", task.getId(), id);
                break;
            }
            result.add(new Ancestor(a.getId(), a.getTitle()));
        }
        return result;
    }

    // ------------------------------------------------------------------------------------------------------ helpers

    /**
     * Tripwire (review T01, TV1 2026-12-09): a group task may get a parent only together with the A′ lock (group FOR
     * UPDATE for a parent's confirmation, then recheck), because the group status paths hold the group only FOR SHARE.
     * PR-T04 removes this check in the same PR that adds A′ and its PostgreSQL race test.
     */
    private static void requirePersonalUntilGroupLock(Long groupId) {
        if (groupId != null) {
            throw new IllegalStateException("Group task hierarchy requires the A' lock (PR-T04)");
        }
    }

    /**
     * Refuses a change under a frozen parent. A parent link to a missing or soft-deleted task, or to a task of another
     * scope, is broken data (the service never writes it): fail closed with DATA_CONFLICT and log the ids only. A
     * {@code repair} (delete of a leaf, move to root) is let through on a broken link, still logged, so the task does
     * not stay stuck until a manual DB fix (review T01, TV1 2026-12-09).
     */
    private void requireParentNotFrozen(TaskEntity task, boolean repair) {
        if (task.getParentTaskId() == null) {
            return;
        }
        LiveTaskState parent = taskRepository.findLiveState(task.getParentTaskId()).orElse(null);
        if (parent == null || !sameScope(parent, task.getOwnerUserId(), task.getGroupId())) {
            if (repair) {
                log.warn("Task {} links to a missing, deleted or out-of-scope parent {}; repair allowed",
                        task.getId(), task.getParentTaskId());
                return;
            }
            throw broken("Task {} links to a missing, deleted or out-of-scope parent {}",
                    task.getId(), task.getParentTaskId());
        }
        requireNotFrozen(parent);
    }

    private static void requireNotFrozen(LiveTaskState parent) {
        if (FREEZING.contains(parent.getStatus())) {
            throw new AppException(ErrorCode.PARENT_FROZEN);
        }
    }

    private LiveTaskState requireParentInScope(Long ownerUserId, Long groupId, Long parentId) {
        LiveTaskState parent = taskRepository.findLiveState(parentId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        if (!sameScope(parent, ownerUserId, groupId)) {
            throw new AppException(ErrorCode.RESOURCE_NOT_FOUND);
        }
        return parent;
    }

    /** Same scope (D19): the same group, or personal with the same owner. */
    private static boolean sameScope(LiveTaskState task, Long ownerUserId, Long groupId) {
        return sameScope(task.getOwnerUserId(), task.getGroupId(), ownerUserId, groupId);
    }

    private static boolean sameScope(Long taskOwnerId, Long taskGroupId, Long ownerUserId, Long groupId) {
        return groupId == null
                ? taskGroupId == null && Objects.equals(taskOwnerId, ownerUserId)
                : Objects.equals(taskGroupId, groupId);
    }

    /**
     * Ancestor ids of a live task, nearest first. The stored chain must be valid: no repeated id, at most
     * {@code HIERARCHY_MAX_DEPTH - 1} ancestors, every ancestor live and in the task's scope. Anything else is broken
     * data and fails closed with DATA_CONFLICT (never read as a valid, truncated chain).
     */
    private List<Long> ancestorsOf(LiveTaskState task) {
        List<Long> ancestors = taskRepository.findAncestorIds(task.getId(), READ_STEPS);
        if (new HashSet<>(ancestors).size() != ancestors.size() || ancestors.contains(task.getId())
                || ancestors.size() >= TaskLimits.HIERARCHY_MAX_DEPTH) {
            throw broken("Task {} has a cyclic or too deep ancestor chain ({} read)", task.getId(), ancestors.size());
        }
        if (!ancestors.isEmpty()) {
            List<LiveTaskState> live = taskRepository.findLiveStates(ancestors);
            boolean valid = live.size() == ancestors.size()
                    && live.stream().allMatch(a -> sameScope(a, task.getOwnerUserId(), task.getGroupId()));
            if (!valid) {
                throw broken("Task {} has a deleted or out-of-scope ancestor", task.getId());
            }
        }
        return ancestors;
    }

    /** Broken stored hierarchy: logged with ids only, answered as 409 DATA_CONFLICT. */
    private static AppException broken(String message, Object... args) {
        log.warn(message, args);
        return new AppException(ErrorCode.DATA_CONFLICT);
    }
}
