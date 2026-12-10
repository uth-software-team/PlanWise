package group16.webapp.modules.task;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskLimits;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.entity.TaskEntity;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

/**
 * Task hierarchy on the personal task API (PR-T03): create a subtask, move (to a parent, to root), list filters,
 * progress and ancestors in the response. Errors are 404 for a parent outside the caller's personal tasks (a group
 * task included: never the group tripwire, never 500) and 409 with the hierarchy codes.
 */
class TaskHierarchyApiTests extends AuthenticatedMvcTest {

    @Autowired
    private TaskRepository taskRepository;

    @BeforeEach
    void cleanTasks() {
        taskRepository.deleteAll();
    }

    // ------------------------------------------------------------------------------------------------- create

    @Test
    void createSubtask_returnsParentAndAncestors_andTheParentShowsProgress() throws Exception {
        long root = createTask("Root", null);
        long mid = createTask("Mid", root);

        callAuthenticated(HttpMethod.POST, "/v1/tasks", taskJson("Leaf", mid))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.parentTaskId").value(mid))
                .andExpect(jsonPath("$.data.progress").value(nullValue()))
                .andExpect(jsonPath("$.data.ancestors[*].title", contains("Mid", "Root")));

        callAuthenticated(HttpMethod.GET, "/v1/tasks/" + mid, null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.parentTaskId").value(root))
                .andExpect(jsonPath("$.data.ancestors[*].id", contains((int) root)))
                .andExpect(jsonPath("$.data.progress.total").value(1))
                .andExpect(jsonPath("$.data.progress.completed").value(0))
                .andExpect(jsonPath("$.data.progress.percent").value(0))
                .andExpect(jsonPath("$.data.progress.completionEligible").value(false));
        callAuthenticated(HttpMethod.GET, "/v1/tasks/" + root, null)
                .andExpect(jsonPath("$.data.parentTaskId").value(nullValue()))
                .andExpect(jsonPath("$.data.ancestors").isEmpty());
    }

    @Test
    void createWithoutParent_isARootAsBefore() throws Exception {
        callAuthenticated(HttpMethod.POST, "/v1/tasks", taskJson("Flat", null))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.parentTaskId").value(nullValue()))
                .andExpect(jsonPath("$.data.progress").value(nullValue()))
                .andExpect(jsonPath("$.data.ancestors").isEmpty());
    }

    @Test
    void createUnderAParentOutsideTheCallersPersonalTasks_is404() throws Exception {
        long mine = createTask("Mine", null);
        long ownerId = taskRepository.findById(mine).orElseThrow().getOwnerUserId();
        long foreign = insertTask(ownerId + 1000, null, "Foreign");
        long groupTask = insertTask(ownerId, 77L, "Group task of the caller");
        long deleted = createTask("Deleted", null);
        callAuthenticated(HttpMethod.DELETE, "/v1/tasks/" + deleted, null).andExpect(status().isNoContent());

        for (long parent : new long[] {foreign, groupTask, deleted, 999_999L}) {
            callAuthenticated(HttpMethod.POST, "/v1/tasks", taskJson("Child", parent))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
        }
        assertThat(taskRepository.count()).isEqualTo(4);
    }

    @Test
    void createUnderAFrozenParent_isRefused() throws Exception {
        long parent = createTask("Parent", null);
        changeStatus(parent, "COMPLETED", 0);

        callAuthenticated(HttpMethod.POST, "/v1/tasks", taskJson("Child", parent))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PARENT_FROZEN"));
    }

    @Test
    void createBelowTheDepthLimit_isRefused() throws Exception {
        long parent = createTask("Level 1", null);
        for (int level = 2; level <= TaskLimits.HIERARCHY_MAX_DEPTH; level++) {
            parent = createTask("Level " + level, parent);
        }

        callAuthenticated(HttpMethod.POST, "/v1/tasks", taskJson("Too deep", parent))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HIERARCHY_DEPTH_EXCEEDED"));
    }

    // --------------------------------------------------------------------------------------------------- move

    @Test
    void moveUnderAParent_thenToRoot() throws Exception {
        long parent = createTask("Parent", null);
        long task = createTask("Task", null);

        move(task, parent, 0)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.parentTaskId").value(parent))
                .andExpect(jsonPath("$.data.version").value(1))
                .andExpect(jsonPath("$.data.ancestors[*].id", contains((int) parent)));
        move(task, null, 1)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.parentTaskId").value(nullValue()))
                .andExpect(jsonPath("$.data.version").value(2))
                .andExpect(jsonPath("$.data.ancestors").isEmpty());
    }

    @Test
    void keepingTheCurrentParent_isNotAMove() throws Exception {
        long parent = createTask("Parent", null);
        long child = createTask("Child", parent);

        move(child, parent, 0)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.version").value(0));
    }

    @Test
    void moveBodyWithoutTheParentTaskIdKey_is400_andTheTaskKeepsItsParent() throws Exception {
        long parent = createTask("Parent", null);
        long child = createTask("Child", parent);

        for (String body : new String[] {"{\"version\":0}", "{\"parentId\":" + parent + ",\"version\":0}"}) {
            callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + child + "/parent", body)
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("INVALID_INPUT"));
        }
        TaskEntity stored = taskRepository.findById(child).orElseThrow();
        assertThat(stored.getParentTaskId()).isEqualTo(parent);
        assertThat(stored.getVersion()).isZero();
    }

    @Test
    void moveUnderItselfOrItsOwnSubtree_isACycle() throws Exception {
        long a = createTask("A", null);
        long b = createTask("B", a);

        move(a, a, 0)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HIERARCHY_CYCLE"));
        move(a, b, 0)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HIERARCHY_CYCLE"));
        assertThat(taskRepository.findById(a).orElseThrow().getParentTaskId()).isNull();
    }

    @Test
    void moveWithAStaleVersion_isRefusedBeforeTheHierarchyRules() throws Exception {
        long a = createTask("A", null);

        move(a, a, 5)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STALE_VERSION"));
    }

    @Test
    void moveOutOfOrIntoAFrozenParent_isRefused() throws Exception {
        long frozen = createTask("Frozen", null);
        long child = createTask("Child", frozen);
        changeStatus(child, "COMPLETED", 0);
        changeStatus(frozen, "COMPLETED", 0);
        long other = createTask("Other", null);

        move(child, null, 1)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PARENT_FROZEN"));
        move(other, frozen, 0)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PARENT_FROZEN"));
    }

    @Test
    void moveUnderAGroupTaskOrAForeignTask_is404() throws Exception {
        long task = createTask("Task", null);
        long ownerId = taskRepository.findById(task).orElseThrow().getOwnerUserId();
        long groupTask = insertTask(ownerId, 77L, "Group task of the caller");
        long foreign = insertTask(ownerId + 1000, null, "Foreign");

        move(task, groupTask, 0).andExpect(status().isNotFound());
        move(task, foreign, 0).andExpect(status().isNotFound());
        // A group task itself is not a personal task (D15).
        move(groupTask, task, 0).andExpect(status().isNotFound());
    }

    @Test
    void moveToRoot_repairsABrokenParentLink() throws Exception {
        long parent = createTask("Parent", null);
        long child = createTask("Child", parent);
        createTask("Grandchild", child);
        // Broken data: the parent row is soft-deleted while it still has a child (the API never allows this).
        TaskEntity p = taskRepository.findById(parent).orElseThrow();
        p.setDeletedAt(java.time.Instant.now());
        taskRepository.saveAndFlush(p);

        // The task stays readable; the broken chain is cut in the ancestors.
        callAuthenticated(HttpMethod.GET, "/v1/tasks/" + child, null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.ancestors").isEmpty());
        move(child, null, 0)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.parentTaskId").value(nullValue()));
    }

    @Test
    void aParentIdWithoutAnyRow_staysReadable_withNoAncestors() throws Exception {
        long task = createTask("Orphan", null);
        // Broken data only possible without the FK (H2 test schema): the parent row does not exist at all.
        TaskEntity t = taskRepository.findById(task).orElseThrow();
        t.setParentTaskId(task + 100_000);
        taskRepository.saveAndFlush(t);

        callAuthenticated(HttpMethod.GET, "/v1/tasks/" + task, null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.parentTaskId").value((int) (task + 100_000)))
                .andExpect(jsonPath("$.data.ancestors").isEmpty());
    }

    // ----------------------------------------------------------------------------------------- list and delete

    @Test
    void listFilters_childrenOfATask_rootsOnly_notBoth() throws Exception {
        long root = createTask("Root", null);
        long c1 = createTask("C1", root);
        long c2 = createTask("C2", root);
        createTask("Grandchild", c1);
        long otherRoot = createTask("Other root", null);
        changeStatus(c2, "COMPLETED", 0);

        callAuthenticated(HttpMethod.GET, "/v1/tasks?parentTaskId=" + root, null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[*].title", org.hamcrest.Matchers.containsInAnyOrder("C1", "C2")))
                .andExpect(jsonPath("$.data.content[?(@.id == " + c1 + ")].progress.total", contains(1)))
                .andExpect(jsonPath("$.data.content[?(@.id == " + c2 + ")].progress", contains(nullValue())))
                .andExpect(jsonPath("$.data.content[0].ancestors").value(nullValue()));
        callAuthenticated(HttpMethod.GET, "/v1/tasks?rootOnly=true", null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[*].id",
                        org.hamcrest.Matchers.containsInAnyOrder((int) root, (int) otherRoot)))
                .andExpect(jsonPath("$.data.content[?(@.id == " + root + ")].progress.percent", contains(50)));
        callAuthenticated(HttpMethod.GET, "/v1/tasks?parentTaskId=" + root + "&rootOnly=true", null)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_INPUT"));
        callAuthenticated(HttpMethod.GET, "/v1/tasks", null)
                .andExpect(jsonPath("$.data.totalElements").value(5));
    }

    @Test
    void listChildrenOfATaskThatIsNotTheCallers_isEmpty() throws Exception {
        long mine = createTask("Mine", null);
        long ownerId = taskRepository.findById(mine).orElseThrow().getOwnerUserId();
        long foreignParent = insertTask(ownerId + 1000, null, "Foreign parent");
        TaskEntity foreignChild = newTask(ownerId + 1000, null, "Foreign child");
        foreignChild.setParentTaskId(foreignParent);
        taskRepository.saveAndFlush(foreignChild);

        callAuthenticated(HttpMethod.GET, "/v1/tasks?parentTaskId=" + foreignParent, null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content").isEmpty());
        callAuthenticated(HttpMethod.GET, "/v1/tasks?parentTaskId=999999", null)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content").isEmpty());
    }

    @Test
    void deletingASubtaskParentCreatedThroughTheApi_isRefused() throws Exception {
        long parent = createTask("Parent", null);
        long child = createTask("Child", parent);

        callAuthenticated(HttpMethod.DELETE, "/v1/tasks/" + parent, null)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("TASK_HAS_CHILDREN"));
        callAuthenticated(HttpMethod.DELETE, "/v1/tasks/" + child, null).andExpect(status().isNoContent());
        callAuthenticated(HttpMethod.GET, "/v1/tasks/" + parent, null)
                .andExpect(jsonPath("$.data.progress").value(nullValue()));
        callAuthenticated(HttpMethod.DELETE, "/v1/tasks/" + parent, null).andExpect(status().isNoContent());
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static String taskJson(String title, Long parentTaskId) {
        return """
                {
                  "title": "%s",
                  "priority": "MEDIUM",
                  "category": "PERSONAL",
                  "estimatedDurationMinutes": 30%s
                }
                """.formatted(title, parentTaskId == null ? "" : ",\n  \"parentTaskId\": " + parentTaskId);
    }

    private long createTask(String title, Long parentTaskId) throws Exception {
        String body = callAuthenticated(HttpMethod.POST, "/v1/tasks", taskJson(title, parentTaskId))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return ((Number) JsonPath.read(body, "$.data.id")).longValue();
    }

    private org.springframework.test.web.servlet.ResultActions move(long taskId, Long parentTaskId, int version)
            throws Exception {
        return callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + taskId + "/parent",
                "{\"parentTaskId\":" + parentTaskId + ",\"version\":" + version + "}");
    }

    private void changeStatus(long taskId, String status, int version) throws Exception {
        callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + taskId + "/status",
                "{\"status\":\"" + status + "\",\"version\":" + version + "}")
                .andExpect(status().isOk());
    }

    private TaskEntity newTask(long ownerId, Long groupId, String title) {
        TaskEntity t = new TaskEntity();
        t.setOwnerUserId(ownerId);
        t.setGroupId(groupId);
        t.setTitle(title);
        t.setDescription("");
        t.setPriority(TaskPriority.MEDIUM);
        t.setCategory(TaskCategory.PERSONAL);
        t.setEstimatedDurationMinutes(30);
        t.setStatus(TaskStatus.TODO);
        return t;
    }

    private long insertTask(long ownerId, Long groupId, String title) {
        return taskRepository.saveAndFlush(newTask(ownerId, groupId, title)).getId();
    }
}
