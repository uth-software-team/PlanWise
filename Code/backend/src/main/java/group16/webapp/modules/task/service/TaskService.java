package group16.webapp.modules.task.service;

import group16.webapp.common.dto.PageResponse;
import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.task.api.GroupTaskUpdateCommand;
import group16.webapp.modules.task.api.GroupTaskUpdateResult;
import group16.webapp.modules.task.api.GroupTaskView;
import group16.webapp.modules.task.api.ReferenceLink;
import group16.webapp.modules.task.api.TaskLimits;
import group16.webapp.modules.task.api.TaskProgressView;
import group16.webapp.modules.task.api.TaskScheduleImpactListener;
import group16.webapp.modules.task.entity.TaskReferenceLink;
import group16.webapp.modules.task.repository.TaskReferenceLinkRepository;
import org.springframework.beans.factory.ObjectProvider;
import group16.webapp.modules.task.api.NewGroupTaskCommand;
import group16.webapp.modules.task.api.NewPersonalTaskCommand;
import group16.webapp.modules.task.api.SchedulableTask;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.api.TaskSummary;
import group16.webapp.modules.task.dto.TaskAncestorResponse;
import group16.webapp.modules.task.dto.TaskCreateRequest;
import group16.webapp.modules.task.dto.TaskMoveRequest;
import group16.webapp.modules.task.dto.TaskProgressResponse;
import group16.webapp.modules.task.dto.TaskResponse;
import group16.webapp.modules.task.dto.TaskStatusRequest;
import group16.webapp.modules.task.dto.TaskUpdateRequest;
import group16.webapp.modules.task.entity.TaskEntity;
import group16.webapp.modules.task.repository.TaskRepository;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.persistence.criteria.Predicate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

@Service
public class TaskService implements TaskApi {

    private static final Set<TaskStatus> SCHEDULABLE_STATUSES =
            EnumSet.of(TaskStatus.TODO, TaskStatus.IN_PROGRESS);

    private final TaskRepository taskRepository;
    private final TaskReferenceLinkRepository linkRepository;
    private final TaskHierarchyService hierarchy;
    private final Clock clock;

    /** Schedule module callback (WP-5); null in plain unit tests and until the schedule module is wired. */
    private ObjectProvider<TaskScheduleImpactListener> impactListener;

    /** Shared EntityManager injected by Spring; null in plain unit tests that build the service by hand. */
    @PersistenceContext
    private EntityManager entityManager;

    @Autowired
    public TaskService(TaskRepository taskRepository, TaskReferenceLinkRepository linkRepository,
                       TaskHierarchyService hierarchy) {
        this(taskRepository, linkRepository, hierarchy, Clock.systemUTC());
    }

    public TaskService(TaskRepository taskRepository, TaskReferenceLinkRepository linkRepository,
                       TaskHierarchyService hierarchy, Clock clock) {
        this.taskRepository = taskRepository;
        this.linkRepository = linkRepository;
        this.hierarchy = hierarchy;
        this.clock = clock;
    }

    @Autowired(required = false)
    public void setImpactListener(ObjectProvider<TaskScheduleImpactListener> impactListener) {
        this.impactListener = impactListener;
    }

    private TaskScheduleImpactListener impactListener() {
        return impactListener == null ? null : impactListener.getIfAvailable();
    }

    @Transactional(readOnly = true)
    public PageResponse<TaskResponse> listTasks(
            Long userId,
            TaskStatus status,
            TaskPriority priority,
            Instant deadlineFrom,
            Instant deadlineTo,
            int page,
            int size) {
        return listTasks(userId, status, priority, deadlineFrom, deadlineTo, null, false, page, size);
    }

    /**
     * Task hierarchy filters (PR-T03): {@code parentTaskId} = the direct children of that task (an id that is not one
     * of the caller's personal tasks simply matches nothing), {@code rootOnly} = tasks without a parent; both together
     * are 400 INVALID_INPUT. Items carry their progress (computed for the page ids only) but no ancestors.
     */
    @Transactional(readOnly = true)
    public PageResponse<TaskResponse> listTasks(
            Long userId,
            TaskStatus status,
            TaskPriority priority,
            Instant deadlineFrom,
            Instant deadlineTo,
            Long parentTaskId,
            boolean rootOnly,
            int page,
            int size) {
        if (deadlineFrom != null && deadlineTo != null && deadlineFrom.isAfter(deadlineTo)) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE);
        }
        if (parentTaskId != null && rootOnly) {
            throw new AppException(ErrorCode.INVALID_INPUT);
        }

        Specification<TaskEntity> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            predicates.add(cb.equal(root.get("ownerUserId"), userId));
            // D15: personal tasks only; group tasks are managed through the assignment module.
            predicates.add(cb.isNull(root.get("groupId")));
            predicates.add(cb.isNull(root.get("deletedAt")));

            if (status != null) {
                predicates.add(cb.equal(root.get("status"), status));
            }
            if (priority != null) {
                predicates.add(cb.equal(root.get("priority"), priority));
            }
            if (deadlineFrom != null) {
                predicates.add(cb.greaterThanOrEqualTo(root.get("deadline"), deadlineFrom));
            }
            if (deadlineTo != null) {
                predicates.add(cb.lessThan(root.get("deadline"), deadlineTo));
            }
            if (parentTaskId != null) {
                predicates.add(cb.equal(root.get("parentTaskId"), parentTaskId));
            }
            if (rootOnly) {
                predicates.add(cb.isNull(root.get("parentTaskId")));
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };

        Pageable pageable = PageRequest.of(
                page,
                size,
                Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id")));
        Instant now = Instant.now(clock);
        Page<TaskEntity> entities = taskRepository.findAll(spec, pageable);
        // One childStats query for the page ids only (at most the page size).
        Map<Long, TaskHierarchyService.Progress> progress =
                hierarchy.progressOf(entities.getContent().stream().map(TaskEntity::getId).toList());
        Page<TaskResponse> result = entities.map(entity -> toResponse(entity, now, progress.get(entity.getId()), null));
        return PageResponse.from(result);
    }

    @Transactional
    public TaskResponse createTask(Long userId, TaskCreateRequest request) {
        Long parentId = request.parentTaskId();
        TaskScheduleImpactListener listener = impactListener();
        boolean parentIsNew = false;
        if (parentId != null) {
            // Task hierarchy (PR-T03): same lock order as updateTask (owner schedule lock, then task rows); every task
            // of the tree shares this owner, so the checks and the Q5 release cannot race another change of the tree.
            if (listener != null) {
                listener.lockOwner(userId);
            }
            // Personal scope only (groupId null): a group task as parent is 404, never the group tripwire.
            hierarchy.checkNewParent(userId, null, parentId);
            parentIsNew = !hierarchy.isParent(parentId);
        }
        TaskEntity entity = new TaskEntity();
        entity.setOwnerUserId(userId);
        entity.setGroupId(null);
        entity.setParentTaskId(parentId);
        entity.setTitle(request.title().trim());
        entity.setDescription(request.description() == null ? "" : request.description());
        entity.setDeadline(request.deadline());
        entity.setPriority(request.priority());
        entity.setCategory(request.category());
        entity.setEstimatedDurationMinutes(request.estimatedDurationMinutes());
        entity.setStatus(TaskStatus.TODO);

        TaskEntity saved = taskRepository.saveAndFlush(entity);
        if (parentIsNew && listener != null) {
            // Q5: a task that becomes a parent is not worked on directly; its future time is released.
            listener.taskBecameParent(userId, parentId);
        }
        return toDetailResponse(saved, Instant.now(clock));
    }

    @Override
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.MANDATORY)
    public SchedulableTask createPersonalTask(Long userId, NewPersonalTaskCommand command) {
        TaskEntity entity = new TaskEntity();
        entity.setOwnerUserId(userId);
        entity.setGroupId(null);
        entity.setTitle(command.title().trim());
        entity.setDescription(command.description() == null ? "" : command.description());
        entity.setDeadline(command.deadline());
        entity.setPriority(command.priority());
        entity.setCategory(command.category());
        entity.setEstimatedDurationMinutes(command.estimatedDurationMinutes());
        entity.setStatus(TaskStatus.TODO);
        TaskEntity saved = taskRepository.saveAndFlush(entity);
        return new SchedulableTask(saved.getId(), saved.getDeadline(), saved.getPriority(),
                saved.getEstimatedDurationMinutes(), saved.getCreatedAt());
    }

    @Transactional(readOnly = true)
    public TaskResponse getTask(Long userId, Long taskId) {
        TaskEntity entity = findOwnedActiveTask(userId, taskId);
        return toDetailResponse(entity, Instant.now(clock));
    }

    /**
     * Moves a personal task under another of the caller's personal tasks, or to root ({@code parentTaskId} null; also
     * the repair of a broken parent link). Keeping the current parent changes nothing (no version bump). The new
     * parent's future time is released when it gets its first child (Q5).
     */
    @Transactional
    public TaskResponse moveTask(Long userId, Long taskId, TaskMoveRequest request) {
        TaskScheduleImpactListener listener = impactListener();
        if (listener != null) {
            listener.lockOwner(userId);
        }
        TaskEntity entity = findOwnedActiveTask(userId, taskId);
        checkVersion(entity, request.version());
        Long newParentId = request.parentTaskId();
        if (Objects.equals(newParentId, entity.getParentTaskId())) {
            return toDetailResponse(entity, Instant.now(clock));
        }
        // Personal task only (findOwnedActiveTask): never reaches the group tripwire.
        hierarchy.checkMove(entity, newParentId);
        boolean parentIsNew = newParentId != null && !hierarchy.isParent(newParentId);
        entity.setParentTaskId(newParentId);
        TaskEntity saved = taskRepository.saveAndFlush(entity);
        if (parentIsNew && listener != null) {
            listener.taskBecameParent(userId, newParentId);
        }
        return toDetailResponse(saved, Instant.now(clock));
    }

    @Transactional
    public TaskResponse updateTask(Long userId, Long taskId, TaskUpdateRequest request) {
        // WP-5 lock order: the owner's schedule lock first, then the task row. Confirm reads the deadline and the
        // estimate under the same lock, so an edit and a Confirm of this owner are serialized.
        TaskScheduleImpactListener listener = impactListener();
        if (listener != null) {
            listener.lockOwner(userId);
        }
        TaskEntity entity = findOwnedActiveTask(userId, taskId);
        checkVersion(entity, request.version());
        Instant previousDeadline = entity.getDeadline();
        Integer previousEstimate = entity.getEstimatedDurationMinutes();

        entity.setTitle(request.title().trim());
        entity.setDescription(request.description() == null ? "" : request.description());
        entity.setDeadline(request.deadline());
        entity.setPriority(request.priority());
        entity.setCategory(request.category());
        entity.setEstimatedDurationMinutes(request.estimatedDurationMinutes());
        entity.setActualDurationMinutes(request.actualDurationMinutes());

        TaskEntity saved = taskRepository.saveAndFlush(entity);
        if (listener != null
                && (!Objects.equals(previousDeadline, saved.getDeadline())
                || !Objects.equals(previousEstimate, saved.getEstimatedDurationMinutes()))) {
            listener.taskInputsChanged(userId, taskId);
        }
        return toListedResponse(saved, Instant.now(clock));
    }

    @Transactional
    public void deleteTask(Long userId, Long taskId) {
        // QA BUG-09: same lock order as updateTask (owner schedule lock, then the task row), so a Delete and a
        // Confirm of this owner are serialized; the task's sessions that still occupy time are then cancelled.
        TaskScheduleImpactListener listener = impactListener();
        if (listener != null) {
            listener.lockOwner(userId);
        }
        TaskEntity entity = findOwnedActiveTask(userId, taskId);
        // Task hierarchy (Q9, Q11): only a leaf whose parent is not frozen; checked under the owner lock.
        hierarchy.checkDelete(entity);
        entity.setDeletedAt(Instant.now(clock));
        taskRepository.saveAndFlush(entity);
        if (listener != null) {
            listener.taskDeleted(userId, taskId);
        }
    }

    @Transactional
    public TaskResponse changeStatus(Long userId, Long taskId, TaskStatusRequest request) {
        // Audit TGE-01: same lock order as updateTask/deleteTask (owner schedule lock, then the task row), so ending a
        // task and a Confirm of this owner are serialized; the time the task's sessions still occupy is released.
        TaskScheduleImpactListener listener = impactListener();
        if (listener != null) {
            listener.lockOwner(userId);
        }
        TaskEntity entity = findOwnedActiveTask(userId, taskId);
        checkVersion(entity, request.version());
        // Task hierarchy (Q1–Q4, Q11): checked under the owner lock, which every task of the tree shares.
        hierarchy.checkStatusChange(entity, request.status());
        TaskStatus previous = entity.getStatus();

        entity.setStatus(request.status());
        TaskEntity saved = taskRepository.saveAndFlush(entity);
        boolean ended = saved.getStatus() == TaskStatus.COMPLETED || saved.getStatus() == TaskStatus.CANCELLED;
        if (listener != null && ended && previous != saved.getStatus()) {
            listener.taskEnded(userId, taskId, saved.getStatus());
        }
        return toListedResponse(saved, Instant.now(clock));
    }

    @Override
    @Transactional(readOnly = true)
    public List<SchedulableTask> schedulableTasks(Long userId, Collection<Long> acceptedGroupTaskIds) {
        List<TaskEntity> entities;
        if (acceptedGroupTaskIds == null || acceptedGroupTaskIds.isEmpty()) {
            entities = taskRepository.findPersonalSchedulable(userId, SCHEDULABLE_STATUSES);
        } else {
            entities = taskRepository.findSchedulableWithGroupTasks(
                    userId, acceptedGroupTaskIds, SCHEDULABLE_STATUSES);
        }
        return entities.stream()
                .map(t -> new SchedulableTask(
                        t.getId(),
                        t.getDeadline(),
                        t.getPriority(),
                        t.getEstimatedDurationMinutes(),
                        t.getCreatedAt()))
                .toList();
    }

    @Override
    public void validateNewGroupTask(NewGroupTaskCommand command) {
        TaskContentNormalizer content = new TaskContentNormalizer("newTask.");
        content.description(command.description(), true);
        content.otherLabel(command.category(), command.categoryOtherLabel(), command.category() == TaskCategory.OTHER);
        content.links(command.referenceLinks());
        content.throwIfInvalid();
    }

    @Override
    @Transactional
    public Long createGroupTask(Long groupId, Long creatorUserId, NewGroupTaskCommand command) {
        // WP-5: new group tasks get the description limit, the OTHER label rule and the link rules (400 fieldErrors).
        TaskContentNormalizer content = new TaskContentNormalizer("newTask.");
        String description = content.description(command.description(), true);
        String otherLabel = content.otherLabel(command.category(), command.categoryOtherLabel(),
                command.category() == TaskCategory.OTHER);
        List<ReferenceLink> links = content.links(command.referenceLinks());
        content.throwIfInvalid();
        // Task hierarchy (PR-T04): checked again here (the assignment module already called checkNewGroupParent under
        // the group FOR UPDATE lock), so no caller can write an unchecked parent link.
        hierarchy.checkNewParent(creatorUserId, groupId, command.parentTaskId());

        TaskEntity entity = new TaskEntity();
        entity.setOwnerUserId(creatorUserId);
        entity.setGroupId(groupId);
        entity.setParentTaskId(command.parentTaskId());
        entity.setTitle(command.title().trim());
        entity.setDescription(description);
        entity.setCategoryOtherLabel(otherLabel);
        entity.setDeadline(command.deadline());
        entity.setPriority(command.priority());
        entity.setCategory(command.category());
        entity.setEstimatedDurationMinutes(command.estimatedDurationMinutes());
        entity.setStatus(TaskStatus.TODO);

        Long id = taskRepository.saveAndFlush(entity).getId();
        saveLinks(id, links);
        return id;
    }

    private void saveLinks(Long taskId, List<ReferenceLink> links) {
        for (int i = 0; i < links.size(); i++) {
            linkRepository.save(new TaskReferenceLink(taskId, i, links.get(i).url(), links.get(i).label()));
        }
        linkRepository.flush();
    }

    private List<ReferenceLink> linksOf(Long taskId) {
        return linkRepository.findByTaskIdOrderByPositionAsc(taskId).stream()
                .map(l -> new ReferenceLink(l.getUrl(), l.getLabel()))
                .toList();
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public GroupTaskUpdateResult updateGroupTask(Long taskId, GroupTaskUpdateCommand command) {
        TaskEntity entity = lockedGroupTask(taskId);
        // Status before version, like transitionGroupTask: an ended task is 409 DATA_CONFLICT for any version.
        if (entity.getStatus() == TaskStatus.COMPLETED || entity.getStatus() == TaskStatus.CANCELLED) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        checkVersion(entity, command.expectedVersion());

        TaskContentNormalizer content = new TaskContentNormalizer("");
        String title = command.title() == null ? "" : command.title().strip();
        if (title.isEmpty()) {
            content.error("title", "must not be blank");
        } else if (TaskContentNormalizer.codePoints(title) > 255) {
            content.error("title", "must be at most 255 characters");
        }
        // Compared as normalized text: a stored legacy description that differs only in line endings or outer
        // whitespace is unchanged, keeps its stored text and is not held to the new limit.
        String newDescription = TaskContentNormalizer.normalizeText(command.description());
        boolean descriptionChanged =
                !newDescription.equals(TaskContentNormalizer.normalizeText(entity.getDescription()));
        content.description(command.description(), descriptionChanged);
        if (command.priority() == null) {
            content.error("priority", "is required");
        }
        if (command.category() == null) {
            content.error("category", "is required");
        }
        if (command.estimatedDurationMinutes() <= 0) {
            content.error("estimatedDurationMinutes", "must be positive");
        } else if (command.estimatedDurationMinutes() > TaskLimits.ESTIMATED_DURATION_MAX_MINUTES) {
            content.error("estimatedDurationMinutes",
                    "must be at most " + TaskLimits.ESTIMATED_DURATION_MAX_MINUTES);
        }
        // Required for a new OTHER label, when switching to OTHER, and for an OTHER task that already has one;
        // an existing unlabeled OTHER task (legacy) stays editable without it.
        boolean labelRequired = command.category() == TaskCategory.OTHER
                && (entity.getCategory() != TaskCategory.OTHER || entity.getCategoryOtherLabel() != null);
        String label = command.category() == null ? null
                : content.otherLabel(command.category(), command.categoryOtherLabel(), labelRequired);
        List<ReferenceLink> links = content.links(command.referenceLinks());
        content.throwIfInvalid();

        List<ReferenceLink> currentLinks = linksOf(taskId);
        Instant previousDeadline = entity.getDeadline();
        int previousEstimate = entity.getEstimatedDurationMinutes();

        List<String> changed = new ArrayList<>();
        if (!title.equals(entity.getTitle().strip())) {
            changed.add("title");
        }
        if (descriptionChanged) {
            changed.add("description");
        }
        if (!Objects.equals(command.deadline(), entity.getDeadline())) {
            changed.add("deadline");
        }
        if (command.priority() != entity.getPriority()) {
            changed.add("priority");
        }
        if (command.category() != entity.getCategory()) {
            changed.add("category");
        }
        if (!Objects.equals(label, entity.getCategoryOtherLabel())) {
            changed.add("categoryOtherLabel");
        }
        if (command.estimatedDurationMinutes() != previousEstimate) {
            changed.add("estimatedDurationMinutes");
        }
        boolean linksChanged = !links.equals(currentLinks);
        if (linksChanged) {
            changed.add("referenceLinks");
        }
        if (changed.isEmpty()) {
            return new GroupTaskUpdateResult(toSummary(entity), List.of(), previousDeadline, previousEstimate);
        }

        boolean columnsChanged = changed.stream().anyMatch(f -> !f.equals("referenceLinks"));
        if (linksChanged) {
            linkRepository.deleteAllByTaskId(taskId);
            saveLinks(taskId, links);
        }
        if (columnsChanged) {
            if (changed.contains("title")) {
                entity.setTitle(title);
            }
            if (descriptionChanged) {
                entity.setDescription(newDescription);
            }
            entity.setDeadline(command.deadline());
            entity.setPriority(command.priority());
            entity.setCategory(command.category());
            entity.setCategoryOtherLabel(label);
            entity.setEstimatedDurationMinutes(command.estimatedDurationMinutes());
            // The UPDATE carries "WHERE version = ?" and increments it (the row is locked, so it cannot lose).
            entity = taskRepository.saveAndFlush(entity);
        } else {
            // Only links changed: no column is dirty, so the version is bumped explicitly (still under the lock).
            taskRepository.bumpVersion(taskId, Instant.now(clock));
            if (entityManager != null) {
                entityManager.refresh(entity);
            }
        }
        return new GroupTaskUpdateResult(toSummary(entity), List.copyOf(changed), previousDeadline, previousEstimate);
    }

    @Override
    @Transactional(readOnly = true)
    public List<TaskSummary> summaries(Collection<Long> taskIds) {
        if (taskIds == null || taskIds.isEmpty()) {
            return List.of();
        }
        return taskRepository.findByIdInAndDeletedAtIsNull(taskIds).stream()
                .map(TaskService::toSummary)
                .toList();
    }

    /** Locks the group task row and re-reads it, so a copy managed before the lock cannot hide a committed change. */
    private TaskEntity lockedGroupTask(Long taskId) {
        TaskEntity entity = taskRepository.findGroupTaskForUpdate(taskId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
        if (entityManager != null) {
            entityManager.refresh(entity);
        }
        return entity;
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public TaskSummary lockGroupTask(Long taskId) {
        return toSummary(lockedGroupTask(taskId));
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public TaskSummary transitionGroupTask(Long taskId, Set<TaskStatus> allowedFrom, TaskStatus to,
                                           Integer expectedVersion) {
        TaskEntity entity = lockedGroupTask(taskId);
        // Status first: a task in the wrong state is 409 DATA_CONFLICT even for a stale
        // version, so a retry of a transition that already happened is never mistaken for a fresh one.
        if (!allowedFrom.contains(entity.getStatus())) {
            throw new AppException(ErrorCode.DATA_CONFLICT);
        }
        if (expectedVersion != null) {
            checkVersion(entity, expectedVersion);
        }
        // Task hierarchy (Q1–Q4, Q11), under A′ (PR-T04): a parent's completion holds the group FOR UPDATE, every other
        // group status path at least FOR SHARE, and a child is only created under the group FOR UPDATE.
        hierarchy.checkStatusChange(entity, to);
        entity.setStatus(to);
        return toSummary(taskRepository.saveAndFlush(entity));
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<Long> findActiveGroupTaskGroupId(Long taskId) {
        if (taskId == null) {
            return Optional.empty();
        }
        // Scalar read: no entity is managed before a later locking read of the same row.
        return taskRepository.findGroupIdByIdAndDeletedAtIsNull(taskId);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public Optional<DeadlineState> lockDeadlineState(Long taskId) {
        if (taskId == null) {
            return Optional.empty();
        }
        Optional<TaskEntity> locked = taskRepository.findActiveForShare(taskId);
        if (locked.isPresent() && entityManager != null) {
            // Re-read: a copy managed before the lock must not hide a change that committed while we waited.
            entityManager.refresh(locked.get());
        }
        return locked.map(t -> new DeadlineState(t.getId(), t.getOwnerUserId(), t.getGroupId(), t.getTitle(),
                t.getDeadline(), t.getDeadlineRevision(), t.getStatus()));
    }

    @Override
    @Transactional(readOnly = true)
    public Map<TaskStatus, Long> groupStatusCounts(Long groupId) {
        if (groupId == null) {
            return Map.of();
        }
        Map<TaskStatus, Long> counts = new EnumMap<>(TaskStatus.class);
        for (Object[] row : taskRepository.countByStatusForGroup(groupId)) {
            counts.put((TaskStatus) row[0], ((Number) row[1]).longValue());
        }
        return counts;
    }

    @Override
    @Transactional(readOnly = true)
    public List<Long> groupTaskIds(Long groupId) {
        if (groupId == null) {
            return List.of();
        }
        return taskRepository.findActiveIdsByGroupId(groupId);
    }

    /** Ids per {@link TaskRepository#findParentIdsAmong} statement, far below the driver's 65535 bind parameters. */
    private static final int PARENT_LOOKUP_CHUNK = 1000;

    @Override
    @Transactional(readOnly = true)
    public Set<Long> parentTaskIds(Collection<Long> taskIds) {
        if (taskIds == null || taskIds.isEmpty()) {
            return Set.of();
        }
        List<Long> ids = taskIds.stream().filter(Objects::nonNull).distinct().toList();
        Set<Long> parents = new java.util.HashSet<>();
        for (int from = 0; from < ids.size(); from += PARENT_LOOKUP_CHUNK) {
            parents.addAll(taskRepository.findParentIdsAmong(
                    ids.subList(from, Math.min(ids.size(), from + PARENT_LOOKUP_CHUNK))));
        }
        return parents;
    }

    @Override
    @Transactional(readOnly = true)
    public List<TaskSummary> personalTaskSummaries(Long userId) {
        if (userId == null) {
            return List.of();
        }
        return taskRepository.findByOwnerUserIdAndGroupIdIsNullAndDeletedAtIsNull(userId).stream()
                .map(t -> new TaskSummary(
                        t.getId(),
                        t.getGroupId(),
                        t.getTitle(),
                        t.getDeadline(),
                        t.getPriority(),
                        t.getStatus(), t.getVersion()))
                .toList();
    }

    @Override
    @Transactional(readOnly = true)
    public Page<GroupTaskView> groupTasks(Long groupId, Pageable pageable) {
        return groupTasks(groupId, null, null, false, pageable);
    }

    @Override
    @Transactional(readOnly = true)
    public Page<GroupTaskView> groupTasks(Long groupId, TaskStatus status, Pageable pageable) {
        return groupTasks(groupId, status, null, false, pageable);
    }

    @Override
    @Transactional(readOnly = true)
    public Page<GroupTaskView> groupTasks(Long groupId, TaskStatus status, Long parentTaskId, boolean rootOnly,
                                          Pageable pageable) {
        Specification<TaskEntity> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            predicates.add(cb.equal(root.get("groupId"), groupId));
            predicates.add(cb.isNull(root.get("deletedAt")));
            if (status != null) {
                predicates.add(cb.equal(root.get("status"), status));
            }
            if (parentTaskId != null) {
                predicates.add(cb.equal(root.get("parentTaskId"), parentTaskId));
            }
            if (rootOnly) {
                predicates.add(cb.isNull(root.get("parentTaskId")));
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };
        Page<TaskEntity> entities = taskRepository.findAll(spec, pageable);
        // One childStats query for the page ids only (at most the page size).
        Map<Long, TaskHierarchyService.Progress> progress =
                hierarchy.progressOf(entities.getContent().stream().map(TaskEntity::getId).toList());
        return entities.map(t -> toGroupView(t, List.of(), progress.get(t.getId())));
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<GroupTaskView> groupTask(Long groupId, Long taskId) {
        if (groupId == null || taskId == null) {
            return Optional.empty();
        }
        return taskRepository.findByIdAndGroupIdAndDeletedAtIsNull(taskId, groupId)
                .map(t -> toGroupView(t, linksOf(t.getId()),
                        hierarchy.progressOf(List.of(t.getId())).get(t.getId())));
    }

    // ------------------------------------------------------------------------------- task hierarchy (PR-T04)

    @Override
    @Transactional(readOnly = true)
    public boolean hasLiveChildren(Long taskId) {
        return taskId != null && hierarchy.isParent(taskId);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean checkNewGroupParent(Long groupId, Long creatorUserId, Long parentTaskId) {
        if (groupId == null || parentTaskId == null) {
            throw new IllegalArgumentException("groupId and parentTaskId are required");
        }
        hierarchy.checkNewParent(creatorUserId, groupId, parentTaskId);
        return !hierarchy.isParent(parentTaskId);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void precheckGroupTransition(Long taskId, Set<TaskStatus> allowedFrom, TaskStatus to,
                                        Integer expectedVersion) {
        // Read without a lock; transitionGroupTask locks, refreshes and checks again. Same order of errors as there:
        // status, then version, then the hierarchy rules.
        taskRepository.findById(taskId)
                .filter(t -> t.getDeletedAt() == null && t.getGroupId() != null)
                .filter(t -> allowedFrom.contains(t.getStatus()))
                .filter(t -> expectedVersion == null || expectedVersion.equals(t.getVersion()))
                .ifPresent(t -> hierarchy.checkStatusChange(t, to));
    }

    private static GroupTaskView toGroupView(TaskEntity t, List<ReferenceLink> links,
                                             TaskHierarchyService.Progress progress) {
        return new GroupTaskView(t.getId(), t.getTitle(), t.getDescription(), t.getDeadline(), t.getPriority(),
                t.getStatus(), t.getEstimatedDurationMinutes(), t.getVersion(), t.getCategory(),
                t.getCategoryOtherLabel(), links, t.getParentTaskId(), progress == null ? null
                : new TaskProgressView(progress.total(), progress.completed(), progress.cancelled(),
                progress.percent(), progress.completionEligible()));
    }

    private TaskEntity findOwnedActiveTask(Long userId, Long taskId) {
        return taskRepository.findByIdAndOwnerUserIdAndGroupIdIsNullAndDeletedAtIsNull(taskId, userId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND));
    }

    private static TaskSummary toSummary(TaskEntity t) {
        return new TaskSummary(
                t.getId(),
                t.getGroupId(),
                t.getTitle(),
                t.getDeadline(),
                t.getPriority(),
                t.getStatus(),
                t.getVersion());
    }

    private static void checkVersion(TaskEntity entity, Integer expectedVersion) {
        if (!Objects.equals(entity.getVersion(), expectedVersion)) {
            throw new AppException(ErrorCode.STALE_VERSION);
        }
    }

    /** Single-task response with progress and ancestors (get, create, move). */
    private TaskResponse toDetailResponse(TaskEntity entity, Instant now) {
        List<TaskAncestorResponse> ancestors = hierarchy.ancestorsForDisplay(entity).stream()
                .map(a -> new TaskAncestorResponse(a.id(), a.title()))
                .toList();
        return toResponse(entity, now, hierarchy.progressOf(List.of(entity.getId())).get(entity.getId()), ancestors);
    }

    /** Response with progress, without ancestors (as in lists). */
    private TaskResponse toListedResponse(TaskEntity entity, Instant now) {
        return toResponse(entity, now, hierarchy.progressOf(List.of(entity.getId())).get(entity.getId()), null);
    }

    private static TaskResponse toResponse(TaskEntity entity, Instant now, TaskHierarchyService.Progress progress,
                                           List<TaskAncestorResponse> ancestors) {
        boolean overdue = entity.getDeadline() != null
                && entity.getDeadline().isBefore(now)
                && entity.getStatus() != TaskStatus.COMPLETED
                && entity.getStatus() != TaskStatus.CANCELLED;

        return new TaskResponse(
                entity.getId(),
                entity.getGroupId(),
                entity.getTitle(),
                entity.getDescription(),
                entity.getDeadline(),
                entity.getPriority(),
                entity.getCategory(),
                entity.getStatus(),
                entity.getEstimatedDurationMinutes(),
                entity.getActualDurationMinutes(),
                overdue,
                entity.getVersion(),
                entity.getCreatedAt(),
                entity.getUpdatedAt(),
                entity.getParentTaskId(),
                progress == null ? null : new TaskProgressResponse(progress.total(), progress.completed(),
                        progress.cancelled(), progress.percent(), progress.completionEligible()),
                ancestors);
    }
}