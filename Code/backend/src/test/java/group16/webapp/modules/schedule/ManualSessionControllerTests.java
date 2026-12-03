package group16.webapp.modules.schedule;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.empty;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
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
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;

/** E1: manual placement, move/resize, atomic task + session, advisory warnings (H2, real modules, real JWT). */
class ManualSessionControllerTests extends AuthenticatedMvcTest {

	private static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

	@Autowired private JdbcTemplate jdbc;
	@Autowired private UserRepository userRepository;
	@Autowired private JwtService jwtService;

	/** Local date three days ahead, so everything below is in the future and on a single weekday. */
	private final LocalDate day = LocalDate.now(ZONE).plusDays(3);

	@BeforeEach
	void availability() throws Exception {
		for (int dow = 1; dow <= 7; dow++) {
			callAuthenticated(HttpMethod.POST, "/v1/availability-rules",
					"{\"dayOfWeek\":" + dow + ",\"startTime\":\"08:00:00\",\"endTime\":\"17:00:00\",\"active\":true}")
					.andExpect(status().isCreated());
		}
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM schedule_conflicts");
		jdbc.update("DELETE FROM schedule_sessions");
		jdbc.update("DELETE FROM schedule_proposals");
		jdbc.update("DELETE FROM fixed_event_exceptions");
		jdbc.update("DELETE FROM fixed_events");
		jdbc.update("DELETE FROM availability_rules");
		jdbc.update("DELETE FROM notifications");
		jdbc.update("DELETE FROM tasks");
	}

	private Instant at(int hour, int minute) {
		return day.atTime(hour, minute).atZone(ZONE).toInstant();
	}

	private long createTask(String title, int minutes, Instant deadline) throws Exception {
		String body = "{\"title\":\"" + title + "\",\"priority\":\"MEDIUM\",\"category\":\"WORK\","
				+ "\"estimatedDurationMinutes\":" + minutes
				+ (deadline == null ? "" : ",\"deadline\":\"" + deadline + "\"") + "}";
		String json = callAuthenticated(HttpMethod.POST, "/v1/tasks", body)
				.andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
		return ((Number) JsonPath.read(json, "$.data.id")).longValue();
	}

	private ResultActions place(long taskId, Instant start, Instant end) throws Exception {
		return callAuthenticated(HttpMethod.POST, "/v1/schedules/sessions",
				"{\"taskId\":" + taskId + ",\"startAt\":\"" + start + "\",\"endAt\":\"" + end + "\"}");
	}

	private String json(ResultActions r) throws Exception {
		return r.andReturn().getResponse().getContentAsString();
	}

	private ResultActions calendar() throws Exception {
		return callAuthenticated(HttpMethod.GET, "/v1/calendar?start=" + at(0, 0) + "&end=" + at(23, 59), null);
	}

	@Test
	void anInsideSessionIsSavedWithoutWarningsAndKeepsTheEstimate() throws Exception {
		long task = createTask("Write report", 120, null);
		place(task, at(10, 0), at(11, 0))
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.data.warnings").value(empty()))
				.andExpect(jsonPath("$.data.session.status").value("CONFIRMED"))
				.andExpect(jsonPath("$.data.session.source").value("MANUAL"))
				.andExpect(jsonPath("$.data.session.manualIntent").value(true))
				.andExpect(jsonPath("$.data.session.startAt").value(at(10, 0).toString()))
				.andExpect(jsonPath("$.data.remainingAutoMinutes").value(60));
	}

	@Test
	void everyApplicableWarningIsReturnedAndTheExactInputIsPersisted() throws Exception {
		callAuthenticated(HttpMethod.POST, "/v1/fixed-events",
				"{\"title\":\"Dinner\",\"recurrenceType\":\"ONCE\",\"startAt\":\"" + at(18, 0)
						+ "\",\"endAt\":\"" + at(19, 0) + "\"}").andExpect(status().isCreated());
		long first = createTask("First", 120, null);
		long firstSession = ((Number) JsonPath.read(json(place(first, at(18, 0), at(19, 0))
				.andExpect(status().isCreated())), "$.data.session.sessionId")).longValue();

		// 30 minutes left, 60 placed: after the deadline, outside availability, over the event and the session.
		long second = createTask("Second", 30, at(17, 0));
		place(second, at(18, 0), at(19, 0))
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.data.warnings[*].code", containsInAnyOrder("SESSION_OVERLAP",
						"FIXED_EVENT_OVERLAP", "OUTSIDE_AVAILABILITY", "DEADLINE_EXCEEDED", "DURATION_EXCEEDED")))
				.andExpect(jsonPath("$.data.remainingAutoMinutes").value(0));

		// The estimate is unchanged and both sessions are in the calendar with their exact times.
		callAuthenticated(HttpMethod.GET, "/v1/tasks/" + second, null)
				.andExpect(jsonPath("$.data.estimatedDurationMinutes").value(30));
		String calendar = json(calendar());
		assertThat((java.util.List<?>) JsonPath.read(calendar, "$.data.sessions")).hasSize(2);
		assertThat(JsonPath.<Number>read(calendar, "$.data.sessions[0].sessionId").longValue()).isEqualTo(firstSession);
		assertThat(JsonPath.<String>read(calendar, "$.data.sessions[1].startAt")).isEqualTo(at(18, 0).toString());
		assertThat(JsonPath.<String>read(calendar, "$.data.sessions[1].endAt")).isEqualTo(at(19, 0).toString());
	}

	@Test
	void invalidRangesAreRejectedAndForeignOrClosedTasksAreRefused() throws Exception {
		long task = createTask("Task", 60, null);
		place(task, at(11, 0), at(10, 0)).andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_TIME_RANGE"));
		place(task, Instant.now().minusSeconds(3600), Instant.now().minusSeconds(1800)).andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_TIME_RANGE"));
		place(task, at(10, 0), at(10, 0).plusSeconds(26 * 3600)).andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_TIME_RANGE"));
		place(987_654L, at(10, 0), at(11, 0)).andExpect(status().isNotFound());

		User stranger = userRepository.save(new User("stranger2@example.com", "$2a$10$hash", "S", null));
		try {
			mockMvc.perform(MockMvcRequestBuilders.post("/v1/schedules/sessions")
							.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(stranger).value())
							.contentType(MediaType.APPLICATION_JSON)
							.content("{\"taskId\":" + task + ",\"startAt\":\"" + at(10, 0) + "\",\"endAt\":\"" + at(11, 0) + "\"}"))
					.andExpect(status().isNotFound());
		} finally {
			userRepository.deleteById(stranger.getId());
		}

		callAuthenticated(HttpMethod.PATCH, "/v1/tasks/" + task + "/status", "{\"status\":\"COMPLETED\",\"version\":0}")
				.andExpect(status().isOk());
		place(task, at(10, 0), at(11, 0)).andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
	}

	@Test
	void aMoveIsVersionedExcludesItselfAndKeepsOtherItemsIntact() throws Exception {
		long task = createTask("Task", 120, null);
		String placed = json(place(task, at(10, 0), at(11, 0)).andExpect(status().isCreated()));
		long id = ((Number) JsonPath.read(placed, "$.data.session.sessionId")).longValue();
		long other = createTask("Other", 60, null);
		place(other, at(13, 0), at(14, 0)).andExpect(status().isCreated());

		// Overlaps only its own old time: no SESSION_OVERLAP warning.
		callAuthenticated(HttpMethod.PATCH, "/v1/schedules/sessions/" + id,
				"{\"startAt\":\"" + at(10, 15) + "\",\"endAt\":\"" + at(11, 45) + "\",\"version\":0}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.warnings").value(empty()))
				.andExpect(jsonPath("$.data.session.version").value(1))
				.andExpect(jsonPath("$.data.session.manualIntent").value(true))
				.andExpect(jsonPath("$.data.remainingAutoMinutes").value(30));

		// Stale version, then an overlap with the other session is advisory.
		callAuthenticated(HttpMethod.PATCH, "/v1/schedules/sessions/" + id,
				"{\"startAt\":\"" + at(12, 30) + "\",\"endAt\":\"" + at(13, 30) + "\",\"version\":0}")
				.andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("STALE_VERSION"));
		callAuthenticated(HttpMethod.PATCH, "/v1/schedules/sessions/" + id,
				"{\"startAt\":\"" + at(12, 30) + "\",\"endAt\":\"" + at(13, 30) + "\",\"version\":1}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.warnings[*].code", containsInAnyOrder("SESSION_OVERLAP")));

		String calendar = json(calendar());
		assertThat((java.util.List<?>) JsonPath.read(calendar, "$.data.sessions")).hasSize(2);
		assertThat(JsonPath.<String>read(calendar, "$.data.sessions[1].startAt")).isEqualTo(at(13, 0).toString());
	}

	@Test
	void aStartedOrMissingSessionCannotBeMoved() throws Exception {
		long task = createTask("Task", 60, null);
		long id = ((Number) JsonPath.read(json(place(task, at(10, 0), at(11, 0))), "$.data.session.sessionId")).longValue();
		jdbc.update("UPDATE schedule_sessions SET start_at = ? WHERE id = ?",
				java.sql.Timestamp.from(Instant.now().minusSeconds(600)), id);
		callAuthenticated(HttpMethod.PATCH, "/v1/schedules/sessions/" + id,
				"{\"startAt\":\"" + at(12, 0) + "\",\"endAt\":\"" + at(13, 0) + "\",\"version\":0}")
				.andExpect(status().isConflict());
		callAuthenticated(HttpMethod.PATCH, "/v1/schedules/sessions/987654",
				"{\"startAt\":\"" + at(12, 0) + "\",\"endAt\":\"" + at(13, 0) + "\",\"version\":0}")
				.andExpect(status().isNotFound());
	}

	@Test
	void timeFreedByAnEarlyCompletionIsNotWarnedAboutAgain() throws Exception {
		long task = createTask("Early", 60, null);
		long id = ((Number) JsonPath.read(json(place(task, at(10, 0), at(11, 0))), "$.data.session.sessionId")).longValue();
		callAuthenticated(HttpMethod.POST, "/v1/schedules/sessions/" + id + "/complete", "{\"version\":0}")
				.andExpect(status().isOk());
		long other = createTask("Next", 60, null);
		place(other, at(10, 0), at(11, 0)).andExpect(status().isCreated())
				.andExpect(jsonPath("$.data.warnings").value(empty()));
	}

	@Test
	void aTaskAndItsFirstSessionAreCreatedTogether() throws Exception {
		callAuthenticated(HttpMethod.POST, "/v1/schedules/manual-tasks",
				"{\"task\":{\"title\":\"Quick\",\"priority\":\"HIGH\",\"category\":\"STUDY\","
						+ "\"estimatedDurationMinutes\":45},\"startAt\":\"" + at(9, 0) + "\",\"endAt\":\"" + at(9, 30) + "\"}")
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.data.session.taskTitle").value("Quick"))
				.andExpect(jsonPath("$.data.warnings").value(empty()))
				.andExpect(jsonPath("$.data.remainingAutoMinutes").value(15));
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tasks WHERE title = 'Quick'", Integer.class)).isEqualTo(1);

		// A rejected range creates neither the task nor the session.
		callAuthenticated(HttpMethod.POST, "/v1/schedules/manual-tasks",
				"{\"task\":{\"title\":\"Nope\",\"priority\":\"HIGH\",\"category\":\"STUDY\","
						+ "\"estimatedDurationMinutes\":45},\"startAt\":\"" + at(9, 30) + "\",\"endAt\":\"" + at(9, 0) + "\"}")
				.andExpect(status().isBadRequest());
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tasks WHERE title = 'Nope'", Integer.class)).isZero();
	}
}
