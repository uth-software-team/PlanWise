package group16.webapp.modules.schedule;

import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;

import java.time.Instant;

/** WP-5 {@code GET /v1/schedules/conflicts/{id}}: owner only (404 for anyone else), resolved rows stay readable. */
class ScheduleConflictControllerTests extends AuthenticatedMvcTest {

	@Autowired private UserRepository userRepository;
	@Autowired private JwtService jwtService;
	@Autowired private JdbcTemplate jdbc;

	private User owner;
	private User stranger;
	private long active;
	private long resolvedWithoutSession;

	@BeforeEach
	void seed() {
		owner = userRepository.findByEmail("caller@example.com").orElseThrow();
		stranger = userRepository.save(new User("stranger@example.com", "$2a$10$hash", "Stranger", null));
		active = insert("ACTIVE", 11_001L, null);
		resolvedWithoutSession = insert("RESOLVED", 11_002L, Instant.now());
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM schedule_conflicts");
		userRepository.deleteById(stranger.getId());
	}

	private long insert(String status, long sessionId, Instant resolvedAt) {
		jdbc.update("INSERT INTO schedule_conflicts (owner_user_id, session_id, task_id, reason_code, cause, status, "
						+ "detected_at, resolved_at) VALUES (?, ?, 5, 'FIXED_EVENT_OVERLAP', 'FIXED_EVENT', ?, "
						+ "CURRENT_TIMESTAMP, ?)", owner.getId(), sessionId, status,
				resolvedAt == null ? null : java.sql.Timestamp.from(resolvedAt));
		return jdbc.queryForObject("SELECT id FROM schedule_conflicts WHERE session_id = ?", Long.class, sessionId);
	}

	private org.springframework.test.web.servlet.ResultActions get(User user, long id) throws Exception {
		return mockMvc.perform(MockMvcRequestBuilders.get("/v1/schedules/conflicts/" + id)
				.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(user).value()));
	}

	@Test
	void theOwnerReadsAnActiveConflict() throws Exception {
		get(owner, active)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.id").value(active))
				.andExpect(jsonPath("$.data.status").value("ACTIVE"))
				.andExpect(jsonPath("$.data.reasonCode").value("FIXED_EVENT_OVERLAP"))
				.andExpect(jsonPath("$.data.cause").value("FIXED_EVENT"))
				.andExpect(jsonPath("$.data.sessionId").value(11_001))
				.andExpect(jsonPath("$.data.resolvedAt").value(nullValue()));
	}

	@Test
	void aResolvedConflictIsReadableEvenWhenItsSessionIsGone() throws Exception {
		get(owner, resolvedWithoutSession)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.status").value("RESOLVED"))
				.andExpect(jsonPath("$.data.resolvedAt").isNotEmpty())
				.andExpect(jsonPath("$.data.sessionStartAt").value(nullValue()))
				.andExpect(jsonPath("$.data.taskTitle").value(nullValue()));
	}

	@Test
	void anotherUserAndAMissingIdBothGet404AndAnonymousGets401() throws Exception {
		get(stranger, active).andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		get(owner, 987_654_321L).andExpect(status().isNotFound());
		callAnonymous(HttpMethod.GET, "/v1/schedules/conflicts/" + active, null).andExpect(status().isUnauthorized());
	}

	@Test
	void theCalendarAlwaysCarriesAConflictsArray() throws Exception {
		mockMvc.perform(MockMvcRequestBuilders.get("/v1/calendar")
						.param("start", Instant.now().toString())
						.param("end", Instant.now().plusSeconds(86_400).toString())
						.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(owner).value()))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.conflicts", hasSize(0)));
	}
}
