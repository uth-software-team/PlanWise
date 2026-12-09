package group16.webapp.modules.group;

import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.assignment.repository.TaskAssignmentRepository;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.entity.TaskEntity;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/**
 * Task hierarchy on group tasks through the real API (PR-T04, H2): the LEADER creates a subtask with
 * {@code POST /v1/assignments} {@code newTask.parentTaskId}; the group task list and detail carry
 * {@code parentTaskId} and {@code progress}; the list filters {@code parentTaskId} / {@code rootOnly}; the parent's
 * completion and cancel follow the T01 rules (Q1, Q2). Concurrency (A′) and the session release (Q5) are covered on
 * PostgreSQL in {@code GroupTaskHierarchyPgTests}.
 */
class GroupTaskHierarchyApiTests extends AuthenticatedMvcTest {

    private static final String LEADER_EMAIL = "caller@example.com";

    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private TeamGroupRepository groupRepository;
    @Autowired private GroupMemberRepository memberRepository;
    @Autowired private TaskRepository taskRepository;
    @Autowired private TaskAssignmentRepository assignmentRepository;
    @Autowired private JdbcTemplate jdbc;

    private final List<Long> extraUserIds = new ArrayList<>();

    private User leader;
    private User memberB;
    private TeamGroup group;
    private TeamGroup otherGroup;

    @BeforeEach
    void seed() {
        leader = userRepository.findByEmail(LEADER_EMAIL).orElseThrow();
        memberB = newUser("hier-b@example.com");
        group = groupRepository.save(new TeamGroup(leader.getId(), "Tree team", ""));
        addMember(group, leader, GroupRole.LEADER);
        addMember(group, memberB, GroupRole.MEMBER);
        otherGroup = groupRepository.save(new TeamGroup(leader.getId(), "Other team", ""));
        addMember(otherGroup, leader, GroupRole.LEADER);
    }

    @AfterEach
    void cleanUp() {
        jdbc.update("DELETE FROM assignment_history");
        jdbc.update("DELETE FROM notifications");
        jdbc.update("DELETE FROM task_assignments");
        jdbc.update("DELETE FROM tasks");
        memberRepository.deleteAllInBatch();
        groupRepository.deleteAllInBatch();
        userRepository.deleteAllById(extraUserIds);
        extraUserIds.clear();
    }

    // ------------------------------------------------------------------------------------------------- create

    @Test
    void leaderCreatesASubtask_listAndDetailShowTheTree() throws Exception {
        long parent = task(group, "Parent", TaskStatus.TODO, null);

        long child = createSubtask(parent, memberB, "Child");

        callAs(memberB, get(tasksUri()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].id").value(child))
                .andExpect(jsonPath("$.data.content[0].parentTaskId").value(parent))
                .andExpect(jsonPath("$.data.content[0].progress").value(nullValue()))
                .andExpect(jsonPath("$.data.content[1].id").value(parent))
                .andExpect(jsonPath("$.data.content[1].parentTaskId").value(nullValue()))
                .andExpect(jsonPath("$.data.content[1].progress.total").value(1))
                .andExpect(jsonPath("$.data.content[1].progress.percent").value(0))
                .andExpect(jsonPath("$.data.content[1].progress.completionEligible").value(false));
        callAs(memberB, get(tasksUri() + "/" + parent))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.parentTaskId").value(nullValue()))
                .andExpect(jsonPath("$.data.progress.total").value(1));
        callAs(memberB, get(tasksUri() + "/" + child))
                .andExpect(jsonPath("$.data.parentTaskId").value(parent))
                .andExpect(jsonPath("$.data.progress").value(nullValue()));
    }

    @Test
    void parentOutsideTheGroup_is404_andNothingIsCreated() throws Exception {
        long otherGroupTask = task(otherGroup, "Other group", TaskStatus.TODO, null);
        long personal = personalTask("Personal");

        for (long parent : new long[] {otherGroupTask, personal, 999_999L}) {
            callAs(leader, post("/v1/assignments").contentType(MediaType.APPLICATION_JSON)
                    .content(subtaskJson(parent, memberB, "Child")))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
        }
        callAs(leader, get(tasksUri())).andExpect(jsonPath("$.data.content", hasSize(0)));
    }

    @Test
    void frozenParent_isRefused() throws Exception {
        long done = task(group, "Done", TaskStatus.COMPLETED, null);
        long cancelled = task(group, "Cancelled", TaskStatus.CANCELLED, null);

        for (long parent : new long[] {done, cancelled}) {
            callAs(leader, post("/v1/assignments").contentType(MediaType.APPLICATION_JSON)
                    .content(subtaskJson(parent, memberB, "Child")))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("PARENT_FROZEN"));
        }
    }

    @Test
    void anInvalidBodyIs400BeforeTheParentGuardAndBeforeTheRelease() throws Exception {
        long done = task(group, "Done", TaskStatus.COMPLETED, null);
        long leaf = task(group, "Leaf", TaskStatus.TODO, null);
        long leafAssignment = acceptedAssignment(leaf, memberB);
        // OTHER without a label: invalid content (WP-5 rule), whatever the parent.
        for (long parent : new long[] {done, leaf, 999_999L}) {
            callAs(leader, post("/v1/assignments").contentType(MediaType.APPLICATION_JSON)
                    .content(subtaskJson(parent, memberB, "Child").replace("\"PROJECT\"", "\"OTHER\"")))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("INVALID_INPUT"))
                    .andExpect(jsonPath("$.data['newTask.categoryOtherLabel']").exists());
        }
        Integer becameParent = jdbc.queryForObject("SELECT count(*) FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'TASK_BECAME_PARENT'", Integer.class, leafAssignment);
        org.assertj.core.api.Assertions.assertThat(becameParent).isZero();
    }

    @Test
    void onlyTheLeaderCreatesASubtask() throws Exception {
        long parent = task(group, "Parent", TaskStatus.TODO, null);

        callAs(memberB, post("/v1/assignments").contentType(MediaType.APPLICATION_JSON)
                .content(subtaskJson(parent, memberB, "Child")))
                .andExpect(status().isForbidden());
        callAs(leader, get(tasksUri() + "?parentTaskId=" + parent)).andExpect(jsonPath("$.data.content", hasSize(0)));
    }

    // ------------------------------------------------------------------------------------------------ filters

    @Test
    void listFilters_childrenRootsNotBoth_unknownParentIsEmpty() throws Exception {
        long parent = task(group, "Parent", TaskStatus.TODO, null);
        long child = createSubtask(parent, memberB, "Child");
        long otherRoot = task(group, "Other root", TaskStatus.TODO, null);
        long foreign = task(otherGroup, "Foreign", TaskStatus.TODO, null);

        callAs(leader, get(tasksUri() + "?parentTaskId=" + parent))
                .andExpect(jsonPath("$.data.content[*].id", contains((int) child)));
        callAs(leader, get(tasksUri() + "?rootOnly=true"))
                .andExpect(jsonPath("$.data.content[*].id", contains((int) otherRoot, (int) parent)));
        callAs(leader, get(tasksUri() + "?parentTaskId=" + parent + "&rootOnly=true"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_INPUT"));
        callAs(leader, get(tasksUri() + "?parentTaskId=" + foreign))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content", hasSize(0)));
    }

    // ------------------------------------------------------------------------------- parent status (Q1, Q2)

    @Test
    void theParentsAssigneeCannotCompleteItWhileAChildIsOpen_thenCanOnceItIsDone() throws Exception {
        long parent = task(group, "Parent", TaskStatus.TODO, null);
        long parentAssignment = acceptedAssignment(parent, memberB);
        long child = createSubtask(parent, memberB, "Child");
        long childAssignment = assignmentOf(child);
        accept(childAssignment, child);

        completeAs(memberB, parentAssignment, version(parent))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PARENT_NOT_ELIGIBLE"));

        completeAs(memberB, childAssignment, version(child)).andExpect(status().isOk());
        completeAs(memberB, parentAssignment, version(parent))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.task.taskStatus").value("COMPLETED"));
    }

    @Test
    void allChildrenCancelled_theParentCanOnlyBeCancelled() throws Exception {
        long parent = task(group, "Parent", TaskStatus.TODO, null);
        long parentAssignment = acceptedAssignment(parent, memberB);
        long child = createSubtask(parent, memberB, "Child");
        cancelAs(leader, child, version(child)).andExpect(status().isOk());

        completeAs(memberB, parentAssignment, version(parent))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PARENT_NOT_ELIGIBLE"));
        callAs(leader, get(tasksUri() + "/" + parent))
                .andExpect(jsonPath("$.data.progress.cancelled").value(1))
                .andExpect(jsonPath("$.data.progress.percent").value(nullValue()));
        cancelAs(leader, parent, version(parent)).andExpect(status().isOk());
    }

    @Test
    void aParentWithAnOpenChildCannotBeCancelled_andAFrozenChildCannotBeReopened() throws Exception {
        long parent = task(group, "Parent", TaskStatus.TODO, null);
        long child = createSubtask(parent, memberB, "Child");

        cancelAs(leader, parent, version(parent))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("TASK_HAS_OPEN_CHILDREN"));

        cancelAs(leader, child, version(child)).andExpect(status().isOk());
        cancelAs(leader, parent, version(parent)).andExpect(status().isOk());
        // A child under a CANCELLED parent is frozen (Q11): no new child either.
        callAs(leader, post("/v1/assignments").contentType(MediaType.APPLICATION_JSON)
                .content(subtaskJson(parent, memberB, "Late child")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("PARENT_FROZEN"));
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private String tasksUri() {
        return "/v1/groups/" + group.getId() + "/tasks";
    }

    private String subtaskJson(long parentTaskId, User assignee, String title) {
        return """
                {"assigneeUserId": %d,
                 "newTask": {"groupId": %d, "title": "%s", "priority": "MEDIUM", "category": "PROJECT",
                             "estimatedDurationMinutes": 30, "parentTaskId": %d}}
                """.formatted(assignee.getId(), group.getId(), title, parentTaskId);
    }

    private long createSubtask(long parentTaskId, User assignee, String title) throws Exception {
        String body = callAs(leader, post("/v1/assignments").contentType(MediaType.APPLICATION_JSON)
                .content(subtaskJson(parentTaskId, assignee, title)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return ((Number) JsonPath.read(body, "$.data.task.taskId")).longValue();
    }

    private long assignmentOf(long taskId) {
        return assignmentRepository.findActiveIdByTaskId(taskId).orElseThrow();
    }

    private void accept(long assignmentId, long taskId) throws Exception {
        callAs(memberB, post("/v1/assignments/" + assignmentId + "/accept").contentType(MediaType.APPLICATION_JSON)
                .content("{\"taskVersion\": " + version(taskId) + "}"))
                .andExpect(status().isOk());
    }

    private long acceptedAssignment(long taskId, User assignee) {
        TaskAssignment a = new TaskAssignment(taskId, assignee.getId(), leader.getId());
        a = assignmentRepository.saveAndFlush(a);
        jdbc.update("UPDATE task_assignments SET status = 'ACCEPTED', responded_at = CURRENT_TIMESTAMP WHERE id = ?",
                a.getId());
        return a.getId();
    }

    private ResultActions completeAs(User user, long assignmentId, int version) throws Exception {
        return callAs(user, patch("/v1/assignments/" + assignmentId + "/task-status")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\": \"COMPLETED\", \"version\": " + version + "}"));
    }

    private ResultActions cancelAs(User user, long taskId, int version) throws Exception {
        return callAs(user, post("/v1/assignments/tasks/" + taskId + "/cancel").contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\": \"No longer needed\", \"version\": " + version + "}"));
    }

    private int version(long taskId) {
        return jdbc.queryForObject("SELECT version FROM tasks WHERE id = ?", Integer.class, taskId);
    }

    private long task(TeamGroup g, String title, TaskStatus status, Long parentId) {
        TaskEntity t = new TaskEntity();
        t.setOwnerUserId(leader.getId());
        t.setGroupId(g.getId());
        t.setParentTaskId(parentId);
        fill(t, title, status);
        return taskRepository.saveAndFlush(t).getId();
    }

    private long personalTask(String title) {
        TaskEntity t = new TaskEntity();
        t.setOwnerUserId(leader.getId());
        fill(t, title, TaskStatus.TODO);
        return taskRepository.saveAndFlush(t).getId();
    }

    private static void fill(TaskEntity t, String title, TaskStatus status) {
        t.setTitle(title);
        t.setDescription("");
        t.setPriority(TaskPriority.MEDIUM);
        t.setCategory(TaskCategory.PROJECT);
        t.setEstimatedDurationMinutes(60);
        t.setStatus(status);
    }

    private User newUser(String email) {
        User user = userRepository.save(new User(email, "$2a$10$hash", "User " + email, null));
        extraUserIds.add(user.getId());
        return user;
    }

    private void addMember(TeamGroup g, User user, GroupRole role) {
        memberRepository.save(new GroupMember(g.getId(), user.getId(), role,
                Instant.now().minus(1, ChronoUnit.HOURS).truncatedTo(ChronoUnit.MILLIS)));
    }

    private ResultActions callAs(User user, MockHttpServletRequestBuilder request) throws Exception {
        return mockMvc.perform(request.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(user).value()));
    }
}
