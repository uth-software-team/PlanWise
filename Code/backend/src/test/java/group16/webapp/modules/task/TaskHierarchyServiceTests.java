package group16.webapp.modules.task;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskLimits;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.entity.TaskEntity;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.modules.task.service.TaskHierarchyService;
import group16.webapp.modules.task.service.TaskHierarchyService.Progress;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;

/**
 * Task hierarchy domain rules (PR-T01, design v4) on the H2 test DB: progress and eligibility, the status, delete,
 * new-parent and move guards, and the guard inside the group status transition. Trees are built through the
 * repository because no API writes {@code parent_task_id} before PR-T03. Data rolls back after each test.
 */
@SpringBootTest
@ActiveProfiles("test")
@Transactional
class TaskHierarchyServiceTests {

    private static final long OWNER = 5151L;
    private static final long OTHER_OWNER = 5252L;
    private static final long GROUP = 6161L;

    @Autowired
    private TaskHierarchyService hierarchy;

    @Autowired
    private TaskRepository repository;

    @Autowired
    private TaskApi taskApi;

    @Autowired
    private JdbcTemplate jdbc;

    // ---------------------------------------------------------------- progress

    @Test
    void progressCountsLiveDirectChildrenAndLeavesAreAbsent() {
        TaskEntity none = personal(null, TaskStatus.TODO);
        TaskEntity partial = personal(null, TaskStatus.TODO);
        personal(partial.getId(), TaskStatus.COMPLETED);
        personal(partial.getId(), TaskStatus.TODO);
        personal(partial.getId(), TaskStatus.IN_PROGRESS);
        personal(partial.getId(), TaskStatus.CANCELLED);
        TaskEntity done = personal(null, TaskStatus.TODO);
        personal(done.getId(), TaskStatus.COMPLETED);
        personal(done.getId(), TaskStatus.CANCELLED);
        TaskEntity allCancelled = personal(null, TaskStatus.TODO);
        personal(allCancelled.getId(), TaskStatus.CANCELLED);
        TaskEntity zero = personal(null, TaskStatus.TODO);
        personal(zero.getId(), TaskStatus.TODO);

        Map<Long, Progress> progress = hierarchy.progressOf(
                List.of(none.getId(), partial.getId(), done.getId(), allCancelled.getId(), zero.getId()));

        assertThat(progress).doesNotContainKey(none.getId());
        // 1 of 3 counted children (the cancelled one is left out), rounded down.
        assertThat(progress.get(partial.getId())).isEqualTo(new Progress(4, 1, 1, 33, false));
        assertThat(progress.get(done.getId())).isEqualTo(new Progress(2, 1, 1, 100, true));
        // Q2: every child cancelled -> no percent and not eligible (the parent can only be cancelled).
        assertThat(progress.get(allCancelled.getId())).isEqualTo(new Progress(1, 0, 1, null, false));
        assertThat(progress.get(zero.getId())).isEqualTo(new Progress(1, 0, 0, 0, false));
        assertThat(hierarchy.progressOf(List.of())).isEmpty();
        assertThat(hierarchy.isParent(partial.getId())).isTrue();
        assertThat(hierarchy.isParent(none.getId())).isFalse();
    }

    // ---------------------------------------------------------------- status change

    @Test
    void parentCompletesOnlyWhenEligible() {
        TaskEntity parent = personal(null, TaskStatus.TODO);
        TaskEntity child = personal(parent.getId(), TaskStatus.IN_PROGRESS);
        personal(parent.getId(), TaskStatus.CANCELLED);

        assertRejected(() -> hierarchy.checkStatusChange(parent, TaskStatus.COMPLETED), ErrorCode.PARENT_NOT_ELIGIBLE);

        child.setStatus(TaskStatus.COMPLETED);
        repository.saveAndFlush(child);
        assertThatCode(() -> hierarchy.checkStatusChange(parent, TaskStatus.COMPLETED)).doesNotThrowAnyException();
    }

    @Test
    void parentWhoseChildrenAreAllCancelledCanOnlyBeCancelled() {
        TaskEntity parent = personal(null, TaskStatus.IN_PROGRESS);
        personal(parent.getId(), TaskStatus.CANCELLED);

        assertRejected(() -> hierarchy.checkStatusChange(parent, TaskStatus.COMPLETED), ErrorCode.PARENT_NOT_ELIGIBLE);
        assertThatCode(() -> hierarchy.checkStatusChange(parent, TaskStatus.CANCELLED)).doesNotThrowAnyException();
    }

    @Test
    void parentCannotBeCancelledWhileAChildIsOpen() {
        TaskEntity parent = personal(null, TaskStatus.TODO);
        personal(parent.getId(), TaskStatus.COMPLETED);
        personal(parent.getId(), TaskStatus.TODO);

        assertRejected(() -> hierarchy.checkStatusChange(parent, TaskStatus.CANCELLED),
                ErrorCode.TASK_HAS_OPEN_CHILDREN);
        // Moving between open statuses stays free for a parent.
        assertThatCode(() -> hierarchy.checkStatusChange(parent, TaskStatus.IN_PROGRESS)).doesNotThrowAnyException();
    }

    @Test
    void childrenOfACompletedOrCancelledParentAreFrozenUntilTheParentIsReopened() {
        TaskEntity parent = personal(null, TaskStatus.COMPLETED);
        TaskEntity child = personal(parent.getId(), TaskStatus.COMPLETED);

        // Q4: reopening a child under a COMPLETED parent is refused.
        assertRejected(() -> hierarchy.checkStatusChange(child, TaskStatus.TODO), ErrorCode.PARENT_FROZEN);
        // The same status again is not a change.
        assertThatCode(() -> hierarchy.checkStatusChange(child, TaskStatus.COMPLETED)).doesNotThrowAnyException();

        parent.setStatus(TaskStatus.CANCELLED);
        repository.saveAndFlush(parent);
        assertRejected(() -> hierarchy.checkStatusChange(child, TaskStatus.TODO), ErrorCode.PARENT_FROZEN);

        parent.setStatus(TaskStatus.TODO);
        repository.saveAndFlush(parent);
        assertThatCode(() -> hierarchy.checkStatusChange(child, TaskStatus.TODO)).doesNotThrowAnyException();
    }

    @Test
    void freezeCheckReadsTheParentFromTheDatabaseNotAStaleManagedCopy() {
        TaskEntity parent = personal(null, TaskStatus.TODO);
        TaskEntity child = personal(parent.getId(), TaskStatus.COMPLETED);
        // The parent stays managed (TODO) in this persistence context; another writer completes it in the database.
        assertThat(repository.findById(parent.getId()).orElseThrow().getStatus()).isEqualTo(TaskStatus.TODO);
        jdbc.update("UPDATE tasks SET status = 'COMPLETED' WHERE id = ?", parent.getId());
        // Why the guard must not use an entity query: it hands back the stale managed copy.
        assertThat(repository.findByIdAndDeletedAtIsNull(parent.getId()).orElseThrow().getStatus())
                .isEqualTo(TaskStatus.TODO);

        assertRejected(() -> hierarchy.checkStatusChange(child, TaskStatus.TODO), ErrorCode.PARENT_FROZEN);
    }

    @Test
    void flatTasksAndLeavesChangeStatusFreely() {
        TaskEntity flat = personal(null, TaskStatus.TODO);
        TaskEntity parent = personal(null, TaskStatus.TODO);
        TaskEntity leaf = personal(parent.getId(), TaskStatus.TODO);

        for (TaskStatus to : TaskStatus.values()) {
            assertThatCode(() -> hierarchy.checkStatusChange(flat, to)).doesNotThrowAnyException();
            assertThatCode(() -> hierarchy.checkStatusChange(leaf, to)).doesNotThrowAnyException();
        }
    }

    // ---------------------------------------------------------------- delete

    @Test
    void onlyALeafUnderAnOpenParentCanBeDeleted() {
        TaskEntity parent = personal(null, TaskStatus.TODO);
        TaskEntity child = personal(parent.getId(), TaskStatus.TODO);

        assertRejected(() -> hierarchy.checkDelete(parent), ErrorCode.TASK_HAS_CHILDREN);
        assertThatCode(() -> hierarchy.checkDelete(child)).doesNotThrowAnyException();

        parent.setStatus(TaskStatus.CANCELLED);
        child.setStatus(TaskStatus.CANCELLED);
        repository.saveAndFlush(parent);
        repository.saveAndFlush(child);
        assertRejected(() -> hierarchy.checkDelete(child), ErrorCode.PARENT_FROZEN);
    }

    @Test
    void parentWithOnlyDeletedChildrenIsALeafAgain() {
        TaskEntity parent = personal(null, TaskStatus.TODO);
        TaskEntity child = personal(parent.getId(), TaskStatus.TODO);
        child.setDeletedAt(Instant.now());
        repository.saveAndFlush(child);

        assertThatCode(() -> hierarchy.checkDelete(parent)).doesNotThrowAnyException();
        assertThatCode(() -> hierarchy.checkStatusChange(parent, TaskStatus.COMPLETED)).doesNotThrowAnyException();
    }

    @Test
    void childOfADeletedOrMissingParentIsBrokenDataAndFailsClosed() {
        TaskEntity parent = personal(null, TaskStatus.TODO);
        TaskEntity orphan = personal(parent.getId(), TaskStatus.TODO);
        parent.setDeletedAt(Instant.now());
        repository.saveAndFlush(parent);
        TaskEntity dangling = personal(-1L, TaskStatus.TODO);

        TaskEntity elsewhere = personal(null, TaskStatus.TODO);
        assertRejected(() -> hierarchy.checkStatusChange(orphan, TaskStatus.COMPLETED), ErrorCode.DATA_CONFLICT);
        assertRejected(() -> hierarchy.checkStatusChange(dangling, TaskStatus.IN_PROGRESS), ErrorCode.DATA_CONFLICT);
        assertRejected(() -> hierarchy.checkMove(orphan, elsewhere.getId()), ErrorCode.DATA_CONFLICT);
        // The two repairs stay open: delete the leaf, or move it to root (then its status can change again).
        assertThatCode(() -> hierarchy.checkDelete(orphan)).doesNotThrowAnyException();
        assertThatCode(() -> hierarchy.checkMove(orphan, null)).doesNotThrowAnyException();
        assertThatCode(() -> hierarchy.checkDelete(dangling)).doesNotThrowAnyException();
        assertThatCode(() -> hierarchy.checkMove(dangling, null)).doesNotThrowAnyException();
    }

    // ---------------------------------------------------------------- new parent

    @Test
    void newParentMustBeLiveInScopeAndOpen() {
        TaskEntity mine = personal(null, TaskStatus.TODO);
        TaskEntity foreign = task(OTHER_OWNER, null, null, TaskStatus.TODO);
        TaskEntity groupTask = task(OWNER, GROUP, null, TaskStatus.TODO);
        TaskEntity deleted = personal(null, TaskStatus.TODO);
        deleted.setDeletedAt(Instant.now());
        repository.saveAndFlush(deleted);
        TaskEntity completed = personal(null, TaskStatus.COMPLETED);

        assertThatCode(() -> hierarchy.checkNewParent(OWNER, null, mine.getId())).doesNotThrowAnyException();
        assertRejected(() -> hierarchy.checkNewParent(OWNER, null, foreign.getId()), ErrorCode.RESOURCE_NOT_FOUND);
        assertRejected(() -> hierarchy.checkNewParent(OWNER, null, groupTask.getId()), ErrorCode.RESOURCE_NOT_FOUND);
        assertRejected(() -> hierarchy.checkNewParent(OWNER, null, deleted.getId()), ErrorCode.RESOURCE_NOT_FOUND);
        assertRejected(() -> hierarchy.checkNewParent(OWNER, null, -1L), ErrorCode.RESOURCE_NOT_FOUND);
        assertRejected(() -> hierarchy.checkNewParent(OWNER, null, completed.getId()), ErrorCode.PARENT_FROZEN);
    }

    @Test
    void newChildMayBeAtLevel64ButNotBelow() {
        List<TaskEntity> chain = chain(TaskLimits.HIERARCHY_MAX_DEPTH);

        // Under level 63: the child is at level 64.
        assertThatCode(() -> hierarchy.checkNewParent(OWNER, null, chain.get(62).getId()))
                .doesNotThrowAnyException();
        // Under level 64: the child would be at level 65.
        assertRejected(() -> hierarchy.checkNewParent(OWNER, null, chain.get(63).getId()),
                ErrorCode.HIERARCHY_DEPTH_EXCEEDED);
    }

    // ---------------------------------------------------------------- move

    @Test
    void moveIntoItsOwnSubtreeIsACycle() {
        TaskEntity a = personal(null, TaskStatus.TODO);
        TaskEntity b = personal(a.getId(), TaskStatus.TODO);
        TaskEntity c = personal(b.getId(), TaskStatus.TODO);

        assertRejected(() -> hierarchy.checkMove(a, a.getId()), ErrorCode.HIERARCHY_CYCLE);
        assertRejected(() -> hierarchy.checkMove(a, b.getId()), ErrorCode.HIERARCHY_CYCLE);
        assertRejected(() -> hierarchy.checkMove(a, c.getId()), ErrorCode.HIERARCHY_CYCLE);
        assertThatCode(() -> hierarchy.checkMove(c, a.getId())).doesNotThrowAnyException();
        assertThatCode(() -> hierarchy.checkMove(c, null)).doesNotThrowAnyException();
    }

    @Test
    void moveIsRefusedOutOfOrIntoAFrozenParent() {
        TaskEntity done = personal(null, TaskStatus.COMPLETED);
        TaskEntity child = personal(done.getId(), TaskStatus.COMPLETED);
        TaskEntity open = personal(null, TaskStatus.TODO);
        TaskEntity loose = personal(null, TaskStatus.TODO);

        assertRejected(() -> hierarchy.checkMove(child, open.getId()), ErrorCode.PARENT_FROZEN);
        assertRejected(() -> hierarchy.checkMove(child, null), ErrorCode.PARENT_FROZEN);
        assertRejected(() -> hierarchy.checkMove(loose, done.getId()), ErrorCode.PARENT_FROZEN);
    }

    @Test
    void moveCountsTheDepthOfTheWholeMovedSubtree() {
        List<TaskEntity> target = chain(60);
        TaskEntity sub = personal(null, TaskStatus.TODO);
        TaskEntity subChild = personal(sub.getId(), TaskStatus.TODO);
        TaskEntity subGrandchild = personal(subChild.getId(), TaskStatus.TODO);

        // Under the level-60 task: sub at level 61, its subtree (height 2) reaches level 63 -> allowed.
        assertThatCode(() -> hierarchy.checkMove(sub, target.get(59).getId())).doesNotThrowAnyException();
        personal(subGrandchild.getId(), TaskStatus.TODO);
        personal(subGrandchild.getId(), TaskStatus.TODO);
        // Now the subtree has height 3: sub at 61, deepest at 64 -> still allowed.
        assertThatCode(() -> hierarchy.checkMove(sub, target.get(59).getId())).doesNotThrowAnyException();
        TaskEntity extra = personal(subGrandchild.getId(), TaskStatus.TODO);
        personal(extra.getId(), TaskStatus.TODO);
        // Height 4: deepest at 65 -> refused.
        assertRejected(() -> hierarchy.checkMove(sub, target.get(59).getId()), ErrorCode.HIERARCHY_DEPTH_EXCEEDED);
    }

    @Test
    void storedSubtreeOfHeight64IsBrokenData() {
        List<TaskEntity> tooDeep = chain(TaskLimits.HIERARCHY_MAX_DEPTH + 1);
        TaskEntity target = personal(null, TaskStatus.TODO);

        // 65 stored levels below the root: height 64 can only come from broken data.
        assertRejected(() -> hierarchy.checkMove(tooDeep.get(0), target.getId()), ErrorCode.DATA_CONFLICT);
    }

    @Test
    void moveToAnotherScopeIsNotFound() {
        TaskEntity mine = personal(null, TaskStatus.TODO);
        TaskEntity foreign = task(OTHER_OWNER, null, null, TaskStatus.TODO);
        TaskEntity groupTask = task(OWNER, GROUP, null, TaskStatus.TODO);

        assertRejected(() -> hierarchy.checkMove(mine, foreign.getId()), ErrorCode.RESOURCE_NOT_FOUND);
        assertRejected(() -> hierarchy.checkMove(mine, groupTask.getId()), ErrorCode.RESOURCE_NOT_FOUND);
    }

    @Test
    void brokenCyclicDataIsRejected() {
        TaskEntity a = personal(null, TaskStatus.TODO);
        TaskEntity b = personal(a.getId(), TaskStatus.TODO);
        a.setParentTaskId(b.getId());
        repository.saveAndFlush(a);
        TaskEntity loose = personal(null, TaskStatus.TODO);

        // Stored broken data is DATA_CONFLICT (and logged), not a cycle the caller asked for.
        assertRejected(() -> hierarchy.checkNewParent(OWNER, null, a.getId()), ErrorCode.DATA_CONFLICT);
        assertRejected(() -> hierarchy.checkMove(loose, b.getId()), ErrorCode.DATA_CONFLICT);
    }

    @Test
    void deletedOrOutOfScopeAncestorsAndParentsAreBrokenData() {
        TaskEntity grandparent = personal(null, TaskStatus.TODO);
        TaskEntity parent = personal(grandparent.getId(), TaskStatus.TODO);
        grandparent.setDeletedAt(Instant.now());
        repository.saveAndFlush(grandparent);
        TaskEntity loose = personal(null, TaskStatus.TODO);
        assertRejected(() -> hierarchy.checkNewParent(OWNER, null, parent.getId()), ErrorCode.DATA_CONFLICT);
        assertRejected(() -> hierarchy.checkMove(loose, parent.getId()), ErrorCode.DATA_CONFLICT);

        TaskEntity foreignRoot = task(OTHER_OWNER, null, null, TaskStatus.TODO);
        TaskEntity linkedAcross = personal(foreignRoot.getId(), TaskStatus.TODO);
        // The foreign root is in the chain of linkedAcross: an ancestor of another owner.
        assertRejected(() -> hierarchy.checkNewParent(OWNER, null, linkedAcross.getId()), ErrorCode.DATA_CONFLICT);
        // And as the direct parent: its status must not freeze a task of another owner.
        foreignRoot.setStatus(TaskStatus.COMPLETED);
        repository.saveAndFlush(foreignRoot);
        assertRejected(() -> hierarchy.checkStatusChange(linkedAcross, TaskStatus.COMPLETED), ErrorCode.DATA_CONFLICT);
    }

    @Test
    void keepingTheCurrentParentIsNotAMoveEvenWhenItIsFrozen() {
        TaskEntity done = personal(null, TaskStatus.COMPLETED);
        TaskEntity child = personal(done.getId(), TaskStatus.COMPLETED);
        TaskEntity root = personal(null, TaskStatus.TODO);

        assertThatCode(() -> hierarchy.checkMove(child, done.getId())).doesNotThrowAnyException();
        assertThatCode(() -> hierarchy.checkMove(root, null)).doesNotThrowAnyException();
    }

    @Test
    void groupTasksCanGetAParentOfTheSameGroup_butAreNeverMoved() {
        TaskEntity groupParent = task(OWNER, GROUP, null, TaskStatus.TODO);
        TaskEntity groupTask = task(OWNER, GROUP, null, TaskStatus.TODO);
        TaskEntity otherGroupTask = task(OWNER, GROUP + 1, null, TaskStatus.TODO);
        TaskEntity personalTask = personal(null, TaskStatus.TODO);

        // PR-T04: a group parent of the same group, created by any member (the owner of a group task is irrelevant).
        assertThatCode(() -> hierarchy.checkNewParent(OTHER_OWNER, GROUP, groupParent.getId()))
                .doesNotThrowAnyException();
        assertRejected(() -> hierarchy.checkNewParent(OWNER, GROUP, otherGroupTask.getId()), ErrorCode.RESOURCE_NOT_FOUND);
        assertRejected(() -> hierarchy.checkNewParent(OWNER, GROUP, personalTask.getId()), ErrorCode.RESOURCE_NOT_FOUND);
        // No group move (TV1 Q-C): still the tripwire.
        assertThatThrownBy(() -> hierarchy.checkMove(groupTask, groupParent.getId()))
                .isInstanceOf(IllegalStateException.class);
        // An edit that keeps the (null) parent of a group task, and a new group root, are not hierarchy writes.
        assertThatCode(() -> hierarchy.checkMove(groupTask, null)).doesNotThrowAnyException();
        assertThatCode(() -> hierarchy.checkNewParent(OWNER, GROUP, null)).doesNotThrowAnyException();
    }

    @Test
    void aNewRootNeedsNoParentCheck() {
        assertThatCode(() -> hierarchy.checkNewParent(OWNER, null, null)).doesNotThrowAnyException();
    }

    // ---------------------------------------------------------------- group status transition

    @Test
    void groupTransitionAppliesTheSameRules() {
        TaskEntity parent = task(OWNER, GROUP, null, TaskStatus.IN_PROGRESS);
        TaskEntity child = task(OWNER, GROUP, parent.getId(), TaskStatus.TODO);

        assertRejected(() -> taskApi.transitionGroupTask(parent.getId(),
                EnumSet.of(TaskStatus.TODO, TaskStatus.IN_PROGRESS), TaskStatus.COMPLETED, null),
                ErrorCode.PARENT_NOT_ELIGIBLE);
        assertRejected(() -> taskApi.transitionGroupTask(parent.getId(),
                EnumSet.of(TaskStatus.TODO, TaskStatus.IN_PROGRESS), TaskStatus.CANCELLED, null),
                ErrorCode.TASK_HAS_OPEN_CHILDREN);

        taskApi.transitionGroupTask(child.getId(), EnumSet.of(TaskStatus.TODO), TaskStatus.COMPLETED, null);
        assertThat(taskApi.transitionGroupTask(parent.getId(),
                EnumSet.of(TaskStatus.TODO, TaskStatus.IN_PROGRESS), TaskStatus.COMPLETED, null).status())
                .isEqualTo(TaskStatus.COMPLETED);

        // The child of a COMPLETED parent is frozen: the LEADER's reopen of it is refused, the parent's is not.
        assertRejected(() -> taskApi.transitionGroupTask(child.getId(), EnumSet.of(TaskStatus.COMPLETED),
                TaskStatus.TODO, null), ErrorCode.PARENT_FROZEN);
        assertThat(taskApi.transitionGroupTask(parent.getId(), EnumSet.of(TaskStatus.COMPLETED),
                TaskStatus.TODO, null).status()).isEqualTo(TaskStatus.TODO);
    }

    // ---------------------------------------------------------------- helpers

    private static void assertRejected(ThrowingCallable call, ErrorCode code) {
        assertThatThrownBy(call)
                .isInstanceOfSatisfying(AppException.class, e -> assertThat(e.getErrorCode()).isEqualTo(code));
    }

    private List<TaskEntity> chain(int length) {
        List<TaskEntity> chain = new ArrayList<>();
        Long parentId = null;
        for (int i = 0; i < length; i++) {
            TaskEntity t = personal(parentId, TaskStatus.TODO);
            chain.add(t);
            parentId = t.getId();
        }
        return chain;
    }

    private TaskEntity personal(Long parentId, TaskStatus status) {
        return task(OWNER, null, parentId, status);
    }

    private TaskEntity task(long ownerId, Long groupId, Long parentId, TaskStatus status) {
        TaskEntity t = new TaskEntity();
        t.setOwnerUserId(ownerId);
        t.setGroupId(groupId);
        t.setParentTaskId(parentId);
        t.setTitle("Hierarchy rule task");
        t.setDescription("");
        t.setPriority(TaskPriority.MEDIUM);
        t.setCategory(TaskCategory.WORK);
        t.setEstimatedDurationMinutes(30);
        t.setStatus(status);
        return repository.saveAndFlush(t);
    }
}
