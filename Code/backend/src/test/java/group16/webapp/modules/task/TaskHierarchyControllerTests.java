package group16.webapp.modules.task;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.entity.TaskEntity;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

/**
 * Task hierarchy guards on the personal task endpoints (PR-T01): HTTP 409 with the new error codes, no change to the
 * stored task, and unchanged behaviour for flat tasks. The parent link is set through the repository because the API
 * cannot write it before PR-T03.
 */
class TaskHierarchyControllerTests extends AuthenticatedMvcTest {

    @Autowired
    private TaskRepository taskRepository;

    @BeforeEach
    void cleanTasks() {
        taskRepository.deleteAll();
    }

    @Test
    void deletingAParentIsRefusedAndTheTaskIsKept() throws Exception {
        long parent = createTask("Parent");
        long child = createTask("Child");
        link(child, parent);

        callAuthenticated(HttpMethod.DELETE, "/v1/tasks/" + parent, null)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("TASK_HAS_CHILDREN"));
        assertThat(taskRepository.findById(parent).orElseThrow().getDeletedAt()).isNull();

        // Leaves first: then the former parent can go too.
        callAuthenticated(HttpMethod.DELETE, "/v1/tasks/" + child, null).andExpect(status().isNoContent());
        callAuthenticated(HttpMethod.DELETE, "/v1/tasks/" + parent, null).andExpect(status().isNoContent());
    }

    @Test
    void completingAParentNeedsEveryChildDone() throws Exception {
        long parent = createTask("Parent");
        long child = createTask("Child");
        link(child, parent);

        // Only the child row changed when it was linked: the parent is still at version 0.
        callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + parent + "/status",
                "{\"status\":\"COMPLETED\",\"version\":0}")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PARENT_NOT_ELIGIBLE"));
        callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + parent + "/status",
                "{\"status\":\"CANCELLED\",\"version\":0}")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("TASK_HAS_OPEN_CHILDREN"));
        assertThat(taskRepository.findById(parent).orElseThrow().getStatus()).isEqualTo(TaskStatus.TODO);

        callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + child + "/status",
                "{\"status\":\"COMPLETED\",\"version\":1}")
                .andExpect(status().isOk());
        callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + parent + "/status",
                "{\"status\":\"COMPLETED\",\"version\":0}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("COMPLETED"));

        // The child is now frozen under its COMPLETED parent: no reopen, no delete.
        callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + child + "/status",
                "{\"status\":\"TODO\",\"version\":2}")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PARENT_FROZEN"));
        callAuthenticated(HttpMethod.DELETE, "/v1/tasks/" + child, null)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PARENT_FROZEN"));
    }

    @Test
    void staleVersionStillWinsOverTheHierarchyRules() throws Exception {
        long parent = createTask("Parent");
        link(createTask("Child"), parent);

        callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + parent + "/status",
                "{\"status\":\"COMPLETED\",\"version\":7}")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STALE_VERSION"));
    }

    @Test
    void flatTaskLifecycleIsUnchanged() throws Exception {
        long task = createTask("Flat");

        callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + task + "/status",
                "{\"status\":\"COMPLETED\",\"version\":0}")
                .andExpect(status().isOk());
        callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + task + "/status",
                "{\"status\":\"TODO\",\"version\":1}")
                .andExpect(status().isOk());
        callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + task + "/status",
                "{\"status\":\"CANCELLED\",\"version\":2}")
                .andExpect(status().isOk());
        callAuthenticated(HttpMethod.DELETE, "/v1/tasks/" + task, null).andExpect(status().isNoContent());
    }

    /** Sets the parent through the repository (the version of the child goes up by one). */
    private void link(long childId, long parentId) {
        TaskEntity child = taskRepository.findById(childId).orElseThrow();
        child.setParentTaskId(parentId);
        taskRepository.saveAndFlush(child);
    }

    private long createTask(String title) throws Exception {
        String body = callAuthenticated(HttpMethod.POST, "/v1/tasks", """
                {
                  "title": "%s",
                  "priority": "MEDIUM",
                  "category": "PERSONAL",
                  "estimatedDurationMinutes": 30
                }
                """.formatted(title))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return ((Number) JsonPath.read(body, "$.data.id")).longValue();
    }
}
