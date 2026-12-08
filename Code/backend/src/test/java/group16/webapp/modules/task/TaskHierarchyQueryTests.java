package group16.webapp.modules.task;

import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskLimits;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.entity.TaskEntity;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.modules.task.repository.TaskRepository.ChildStats;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Task hierarchy reads of {@link TaskRepository} (PR-T02) on the isolated H2 test DB: live child counts, per-parent
 * child statistics, and the bounded recursive ancestor / subtree-height queries. The same recursive queries run on
 * PostgreSQL in {@code TaskHierarchyMigrationPgTests}. Data rolls back after each test.
 */
@SpringBootTest
@ActiveProfiles("test")
@Transactional
class TaskHierarchyQueryTests {

    private static final long OWNER = 4242L;
    private static final int READ_STEPS = TaskLimits.HIERARCHY_MAX_DEPTH + 1;

    @Autowired
    private TaskRepository repository;

    @Test
    void childCountAndStatsCountOnlyLiveDirectChildren() {
        TaskEntity parent = task(null, TaskStatus.TODO);
        task(parent.getId(), TaskStatus.TODO);
        task(parent.getId(), TaskStatus.IN_PROGRESS);
        task(parent.getId(), TaskStatus.COMPLETED);
        task(parent.getId(), TaskStatus.COMPLETED);
        TaskEntity cancelled = task(parent.getId(), TaskStatus.CANCELLED);
        TaskEntity deleted = task(parent.getId(), TaskStatus.COMPLETED);
        deleted.setDeletedAt(Instant.now());
        repository.saveAndFlush(deleted);
        // A grandchild is not a direct child of the parent.
        task(cancelled.getId(), TaskStatus.COMPLETED);

        assertThat(repository.countLiveChildren(parent.getId())).isEqualTo(5);

        Map<Long, ChildStats> stats = statsOf(List.of(parent.getId(), cancelled.getId()));
        assertThat(stats.get(parent.getId()).getTotal()).isEqualTo(5L);
        assertThat(stats.get(parent.getId()).getCompleted()).isEqualTo(2L);
        assertThat(stats.get(parent.getId()).getCancelled()).isEqualTo(1L);
        assertThat(stats.get(cancelled.getId()).getTotal()).isEqualTo(1L);
    }

    @Test
    void leafAndParentWithOnlyDeletedChildrenHaveNoStats() {
        TaskEntity leaf = task(null, TaskStatus.TODO);
        TaskEntity formerParent = task(null, TaskStatus.TODO);
        TaskEntity child = task(formerParent.getId(), TaskStatus.CANCELLED);
        child.setDeletedAt(Instant.now());
        repository.saveAndFlush(child);

        assertThat(repository.countLiveChildren(formerParent.getId())).isZero();
        assertThat(repository.childStats(List.of(leaf.getId(), formerParent.getId()))).isEmpty();
    }

    @Test
    void childStatsOfAnEmptyIdListIsEmpty() {
        task(task(null, TaskStatus.TODO).getId(), TaskStatus.TODO);

        assertThat(repository.childStats(List.of())).isEmpty();
    }

    @Test
    void nullParentIdCountsNoChildrenInsteadOfEveryRootTask() {
        // Regression (T02 review): a derived query would read null as "parent_task_id IS NULL" and count the roots.
        task(null, TaskStatus.TODO);
        task(null, TaskStatus.TODO);

        assertThat(repository.countLiveChildren(null)).isZero();
    }

    @Test
    void ancestorsAreNearestFirstAndEmptyForRootOrMissingTask() {
        TaskEntity root = task(null, TaskStatus.TODO);
        TaskEntity child = task(root.getId(), TaskStatus.TODO);
        TaskEntity grandchild = task(child.getId(), TaskStatus.TODO);

        assertThat(repository.findAncestorIds(grandchild.getId(), READ_STEPS))
                .containsExactly(child.getId(), root.getId());
        assertThat(repository.findAncestorIds(root.getId(), READ_STEPS)).isEmpty();
        assertThat(repository.findAncestorIds(-1L, READ_STEPS)).isEmpty();
    }

    @Test
    void ancestorReadStopsAtTheStepLimitSoTheCallerCanDetectTooDeepChains() {
        List<TaskEntity> chain = chain(70);
        TaskEntity deepest = chain.get(chain.size() - 1);

        List<Long> ancestors = repository.findAncestorIds(deepest.getId(), READ_STEPS);

        assertThat(ancestors).hasSize(READ_STEPS);
        assertThat(ancestors.get(0)).isEqualTo(chain.get(chain.size() - 2).getId());
    }

    @Test
    void subtreeHeightIgnoresDeletedBranchesAndIsNullForMissingTask() {
        TaskEntity root = task(null, TaskStatus.TODO);
        TaskEntity child = task(root.getId(), TaskStatus.TODO);
        task(child.getId(), TaskStatus.TODO);
        TaskEntity deletedBranch = task(root.getId(), TaskStatus.TODO);
        TaskEntity belowDeleted = task(deletedBranch.getId(), TaskStatus.TODO);
        task(belowDeleted.getId(), TaskStatus.TODO);
        deletedBranch.setDeletedAt(Instant.now());
        repository.saveAndFlush(deletedBranch);

        assertThat(repository.findSubtreeHeight(root.getId(), READ_STEPS)).isEqualTo(2);
        assertThat(repository.findSubtreeHeight(child.getId(), READ_STEPS)).isEqualTo(1);
        assertThat(repository.findSubtreeHeight(belowDeleted.getId(), READ_STEPS)).isEqualTo(1);
        assertThat(repository.findSubtreeHeight(-1L, READ_STEPS)).isNull();
    }

    @Test
    void recursiveReadsStopOnCyclicData() {
        // The service never writes a cycle; the reads must still terminate if bad data exists.
        TaskEntity a = task(null, TaskStatus.TODO);
        TaskEntity b = task(a.getId(), TaskStatus.TODO);
        a.setParentTaskId(b.getId());
        repository.saveAndFlush(a);

        assertThat(repository.findAncestorIds(a.getId(), READ_STEPS)).hasSize(READ_STEPS);
        assertThat(repository.findSubtreeHeight(a.getId(), READ_STEPS)).isEqualTo(READ_STEPS);
    }

    private Map<Long, ChildStats> statsOf(List<Long> parentIds) {
        return repository.childStats(parentIds).stream()
                .collect(Collectors.toMap(ChildStats::getParentTaskId, Function.identity()));
    }

    private List<TaskEntity> chain(int length) {
        List<TaskEntity> chain = new ArrayList<>();
        Long parentId = null;
        for (int i = 0; i < length; i++) {
            TaskEntity t = task(parentId, TaskStatus.TODO);
            chain.add(t);
            parentId = t.getId();
        }
        return chain;
    }

    private TaskEntity task(Long parentId, TaskStatus status) {
        TaskEntity t = new TaskEntity();
        t.setOwnerUserId(OWNER);
        t.setParentTaskId(parentId);
        t.setTitle("Hierarchy task");
        t.setDescription("");
        t.setPriority(TaskPriority.MEDIUM);
        t.setCategory(TaskCategory.WORK);
        t.setEstimatedDurationMinutes(30);
        t.setStatus(status);
        return repository.saveAndFlush(t);
    }
}
