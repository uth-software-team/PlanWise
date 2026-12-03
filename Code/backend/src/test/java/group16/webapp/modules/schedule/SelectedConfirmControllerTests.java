package group16.webapp.modules.schedule;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;

/** E2: nearest alternatives, selected Confirm, left-out sessions and explicit replacement (H2, real modules). */
class SelectedConfirmControllerTests extends AuthenticatedMvcTest {

	private static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

	@Autowired private JdbcTemplate jdbc;

	private final LocalDate day = LocalDate.now(ZONE).plusDays(2);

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

	private String json(ResultActions r) throws Exception {
		return r.andReturn().getResponse().getContentAsString();
	}

	private long createTask(String title, int minutes, String priority) throws Exception {
		return ((Number) JsonPath.read(json(callAuthenticated(HttpMethod.POST, "/v1/tasks",
				"{\"title\":\"" + title + "\",\"priority\":\"" + priority + "\",\"category\":\"WORK\","
						+ "\"estimatedDurationMinutes\":" + minutes + "}").andExpect(status().isCreated())),
				"$.data.id")).longValue();
	}

	private String generate() throws Exception {
		return json(callAuthenticated(HttpMethod.POST, "/v1/schedules/generate",
				"{\"windowStart\":\"" + at(0, 0) + "\",\"windowEnd\":\"" + at(23, 59) + "\"}").andExpect(status().isOk()));
	}

	private ResultActions confirm(String proposal, String extra) throws Exception {
		long id = ((Number) JsonPath.read(proposal, "$.data.proposalId")).longValue();
		int version = JsonPath.read(proposal, "$.data.version");
		return callAuthenticated(HttpMethod.POST, "/v1/schedules/" + id + "/confirm",
				"{\"version\":" + version + (extra == null ? "" : "," + extra) + "}");
	}

	@Test
	void alternativesAreTheNearestValidTimesAndNoSlotIsExplained() throws Exception {
		long task = createTask("Study", 60, "MEDIUM");
		callAuthenticated(HttpMethod.POST, "/v1/fixed-events",
				"{\"title\":\"Class\",\"recurrenceType\":\"ONCE\",\"startAt\":\"" + at(10, 0) + "\",\"endAt\":\"" + at(11, 0) + "\"}")
				.andExpect(status().isCreated());

		// Around 10:30 with a class 10:00-11:00: 11:00-12:00 is 30 minutes away, 09:00-10:00 is 90.
		callAuthenticated(HttpMethod.POST, "/v1/schedules/alternatives",
				"{\"taskId\":" + task + ",\"durationMinutes\":60,\"around\":\"" + at(10, 30) + "\",\"limit\":2}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.alternatives", hasSize(2)))
				.andExpect(jsonPath("$.data.alternatives[0].startAt").value(at(11, 0).toString()))
				.andExpect(jsonPath("$.data.alternatives[0].endAt").value(at(12, 0).toString()))
				.andExpect(jsonPath("$.data.alternatives[0].distanceMinutes").value(30))
				.andExpect(jsonPath("$.data.alternatives[1].startAt").value(at(9, 0).toString()))
				.andExpect(jsonPath("$.data.noSlotReason").value(org.hamcrest.Matchers.nullValue()));

		// Longer than any free stretch: nothing, with the reason.
		callAuthenticated(HttpMethod.POST, "/v1/schedules/alternatives",
				"{\"taskId\":" + task + ",\"durationMinutes\":600,\"around\":\"" + at(10, 30) + "\"}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.alternatives").value(empty()))
				.andExpect(jsonPath("$.data.noSlotReason").value("NO_FREE_SLOT"));
		callAuthenticated(HttpMethod.POST, "/v1/schedules/alternatives",
				"{\"taskId\":987654,\"durationMinutes\":60}").andExpect(status().isNotFound());
	}

	@Test
	void onlyTheChosenSessionsAreConfirmedAndTheRestKeepsItsTimeUnscheduled() throws Exception {
		long a = createTask("Alpha", 60, "URGENT");
		long b = createTask("Beta", 60, "LOW");
		String draft = generate();
		assertThat((java.util.List<?>) JsonPath.read(draft, "$.data.sessions")).hasSize(2);
		long first = ((Number) JsonPath.read(draft, "$.data.sessions[0].sessionId")).longValue();
		long second = ((Number) JsonPath.read(draft, "$.data.sessions[1].sessionId")).longValue();

		confirm(draft, "\"sessionIds\":[]").andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		confirm(draft, "\"sessionIds\":[987654]").andExpect(status().isNotFound());

		confirm(draft, "\"sessionIds\":[" + first + "]").andExpect(status().isOk())
				.andExpect(jsonPath("$.data.status").value("CONFIRMED"))
				.andExpect(jsonPath("$.data.unscheduledTasks", hasSize(1)))
				.andExpect(jsonPath("$.data.unscheduledTasks[0].reason").value("NOT_SELECTED"))
				.andExpect(jsonPath("$.data.unscheduledTasks[0].missingMinutes").value(60));
		assertThat(jdbc.queryForObject("SELECT status FROM schedule_sessions WHERE id = ?", String.class, first)).isEqualTo("CONFIRMED");
		assertThat(jdbc.queryForObject("SELECT status FROM schedule_sessions WHERE id = ?", String.class, second)).isEqualTo("CANCELLED");
		assertThat(jdbc.queryForObject("SELECT cancel_reason FROM schedule_sessions WHERE id = ?", String.class, second)).isEqualTo("NOT_SELECTED");

		// The left-out task still has all its minutes: a new draft schedules it again.
		String again = generate();
		assertThat((java.util.List<?>) JsonPath.read(again, "$.data.sessions")).hasSize(1);
		assertThat(a + b).isPositive();
	}

	@Test
	void aConflictingSelectedSessionFailsTheWholeConfirmAndChangesNothing() throws Exception {
		createTask("Alpha", 60, "URGENT");
		createTask("Beta", 60, "LOW");
		String draft = generate();
		long first = ((Number) JsonPath.read(draft, "$.data.sessions[0].sessionId")).longValue();
		long second = ((Number) JsonPath.read(draft, "$.data.sessions[1].sessionId")).longValue();
		String start = JsonPath.read(draft, "$.data.sessions[1].startAt");
		String end = JsonPath.read(draft, "$.data.sessions[1].endAt");
		// A personal event now covers the second session: choosing it must fail, choosing only the first must not.
		callAuthenticated(HttpMethod.POST, "/v1/fixed-events",
				"{\"title\":\"Blocker\",\"recurrenceType\":\"ONCE\",\"startAt\":\"" + start + "\",\"endAt\":\"" + end + "\"}")
				.andExpect(status().isCreated());
		confirm(draft, "\"sessionIds\":[" + first + "," + second + "]").andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("CONSTRAINT_VIOLATION"));
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_sessions WHERE status = 'CONFIRMED'", Integer.class)).isZero();
		assertThat(jdbc.queryForObject("SELECT status FROM schedule_proposals", String.class)).isEqualTo("PROPOSED");
	}

	@Test
	void aReplacementIsExplicitVersionedPreviewedAndAtomic() throws Exception {
		long task = createTask("Alpha", 120, "HIGH");
		long keep = createTask("Keep", 60, "LOW");
		long manual = ((Number) JsonPath.read(json(callAuthenticated(HttpMethod.POST, "/v1/schedules/sessions",
				"{\"taskId\":" + task + ",\"startAt\":\"" + at(13, 0) + "\",\"endAt\":\"" + at(14, 0) + "\"}")
				.andExpect(status().isCreated())), "$.data.session.sessionId")).longValue();
		long other = ((Number) JsonPath.read(json(callAuthenticated(HttpMethod.POST, "/v1/schedules/sessions",
				"{\"taskId\":" + keep + ",\"startAt\":\"" + at(15, 0) + "\",\"endAt\":\"" + at(16, 0) + "\"}")
				.andExpect(status().isCreated())), "$.data.session.sessionId")).longValue();

		String draft = generate();
		assertThat((java.util.List<?>) JsonPath.read(draft, "$.data.sessions")).hasSize(1);
		long proposed = ((Number) JsonPath.read(draft, "$.data.sessions[0].sessionId")).longValue();

		// Without naming it, a draft session never replaces anything.
		String replaceBody = "\"sessionIds\":[" + proposed + "],\"replacements\":[{\"proposedSessionId\":" + proposed
				+ ",\"replacesSessionId\":" + manual + ",\"replacesSessionVersion\":%d}]";
		long id = ((Number) JsonPath.read(draft, "$.data.proposalId")).longValue();
		int version = JsonPath.read(draft, "$.data.version");

		callAuthenticated(HttpMethod.POST, "/v1/schedules/" + id + "/confirm-preview",
				"{\"version\":" + version + "," + replaceBody.formatted(0) + "}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.valid").value(true))
				.andExpect(jsonPath("$.data.replacements[0].oldStartAt").value(at(13, 0).toString()))
				.andExpect(jsonPath("$.data.replacements[0].newStartAt").value(
						JsonPath.<String>read(draft, "$.data.sessions[0].startAt")));
		assertThat(jdbc.queryForObject("SELECT status FROM schedule_sessions WHERE id = ?", String.class, manual)).isEqualTo("CONFIRMED");

		// A stale target version and a target of another task both fail the whole confirm.
		callAuthenticated(HttpMethod.POST, "/v1/schedules/" + id + "/confirm",
				"{\"version\":" + version + "," + replaceBody.formatted(5) + "}")
				.andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("STALE_VERSION"));
		callAuthenticated(HttpMethod.POST, "/v1/schedules/" + id + "/confirm",
				"{\"version\":" + version + "," + replaceBody.formatted(0).replace("\"replacesSessionId\":" + manual,
						"\"replacesSessionId\":" + other) + "}")
				.andExpect(status().isBadRequest());
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_sessions WHERE status = 'CONFIRMED'", Integer.class)).isEqualTo(2);

		callAuthenticated(HttpMethod.POST, "/v1/schedules/" + id + "/confirm",
				"{\"version\":" + version + "," + replaceBody.formatted(0) + "}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.replacedSessions", hasSize(1)))
				.andExpect(jsonPath("$.data.replacedSessions[0].sessionId").value(manual));
		assertThat(jdbc.queryForObject("SELECT status FROM schedule_sessions WHERE id = ?", String.class, manual)).isEqualTo("CANCELLED");
		assertThat(jdbc.queryForObject("SELECT cancel_reason FROM schedule_sessions WHERE id = ?", String.class, manual)).isEqualTo("REPLACED");
		assertThat(jdbc.queryForObject("SELECT status FROM schedule_sessions WHERE id = ?", String.class, proposed)).isEqualTo("CONFIRMED");
		assertThat(jdbc.queryForObject("SELECT status FROM schedule_sessions WHERE id = ?", String.class, other)).isEqualTo("CONFIRMED");
	}

	@Test
	void theLegacyBodyStillConfirmsTheWholeBatch() throws Exception {
		createTask("Alpha", 60, "HIGH");
		createTask("Beta", 60, "LOW");
		confirm(generate(), null).andExpect(status().isOk())
				.andExpect(jsonPath("$.data.sessions[*].status", contains("CONFIRMED", "CONFIRMED")))
				.andExpect(jsonPath("$.data.unscheduledTasks").value(empty()));
	}
}
