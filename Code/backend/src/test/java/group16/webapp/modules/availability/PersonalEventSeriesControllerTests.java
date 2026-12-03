package group16.webapp.modules.availability;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.modules.availability.api.CalendarApi;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.List;

/**
 * E1 personal events (H2, real modules, real JWT): custom weekday series, single-occurrence delete, scoped edits that
 * keep the past, preview, advisory overlap and the busy time that Generate really reuses.
 */
class PersonalEventSeriesControllerTests extends AuthenticatedMvcTest {

	private static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

	@Autowired private JdbcTemplate jdbc;
	@Autowired private CalendarApi calendarApi;

	private final LocalDate nextMonday = LocalDate.now(ZONE).plusDays(2).with(TemporalAdjusters.nextOrSame(DayOfWeek.MONDAY));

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

	private static Instant at(LocalDate day, int hour) {
		return day.atTime(hour, 0).atZone(ZONE).toInstant();
	}

	private static String weekdaySeries(String title, LocalDate first, String weekdays, String endPart) {
		return "{\"title\":\"" + title + "\",\"recurrenceType\":\"CUSTOM\",\"startAt\":\"" + at(first, 8) + "\","
				+ "\"endAt\":\"" + at(first, 17) + "\",\"timeZone\":\"Asia/Ho_Chi_Minh\",\"location\":\"Office\","
				+ "\"url\":\"https://example.com/room\",\"rule\":{\"unit\":\"WEEK\",\"interval\":1,\"weekdays\":["
				+ weekdays + "]," + endPart + "}}";
	}

	private String json(ResultActions r) throws Exception {
		return r.andReturn().getResponse().getContentAsString();
	}

	private ResultActions calendar(LocalDate from, LocalDate to) throws Exception {
		return callAuthenticated(HttpMethod.GET, "/v1/calendar?start=" + at(from, 0) + "&end=" + at(to, 0), null);
	}

	private long create(String body) throws Exception {
		return ((Number) JsonPath.read(json(callAuthenticated(HttpMethod.POST, "/v1/fixed-events", body)
				.andExpect(status().isCreated())), "$.data.id")).longValue();
	}

	@Test
	void aWeekdaySeriesShowsFiveOccurrencesWithKeysAndMetadata() throws Exception {
		long id = create(weekdaySeries("Office", nextMonday, "1,2,3,4,5", "\"endMode\":\"NEVER\""));
		callAuthenticated(HttpMethod.GET, "/v1/fixed-events/" + id, null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.recurrenceType").value("CUSTOM"))
				.andExpect(jsonPath("$.data.rule.weekdays", hasSize(5)))
				.andExpect(jsonPath("$.data.location").value("Office"))
				.andExpect(jsonPath("$.data.url").value("https://example.com/room"));

		String cal = json(calendar(nextMonday, nextMonday.plusDays(7)).andExpect(status().isOk())
				.andExpect(jsonPath("$.data.fixedEvents", hasSize(5))));
		assertThat(JsonPath.<String>read(cal, "$.data.fixedEvents[0].startAt")).isEqualTo(at(nextMonday, 8).toString());
		assertThat(JsonPath.<String>read(cal, "$.data.fixedEvents[0].occurrenceKey")).isNotBlank();
		assertThat(JsonPath.<String>read(cal, "$.data.fixedEvents[0].location")).isEqualTo("Office");

		// Another user's id and the preview of an unsaved request.
		callAuthenticated(HttpMethod.GET, "/v1/fixed-events/987654", null).andExpect(status().isNotFound());
		callAuthenticated(HttpMethod.POST, "/v1/fixed-events/preview?limit=7",
				weekdaySeries("Preview", nextMonday, "1,3", "\"endMode\":\"COUNT\",\"count\":4"))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.occurrences", hasSize(4)))
				.andExpect(jsonPath("$.data.truncated").value(false));
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM fixed_events", Integer.class)).isEqualTo(1);
	}

	@Test
	void invalidRulesAreFieldErrorsAndAnOverlapIsOnlyAWarning() throws Exception {
		callAuthenticated(HttpMethod.POST, "/v1/fixed-events",
				weekdaySeries("Bad", nextMonday, "1", "\"endMode\":\"UNTIL\""))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.data['rule.until']").exists());
		callAuthenticated(HttpMethod.POST, "/v1/fixed-events",
				"{\"title\":\"Bad\",\"recurrenceType\":\"CUSTOM\",\"startAt\":\"" + at(nextMonday, 8) + "\",\"endAt\":\""
						+ at(nextMonday, 9) + "\",\"url\":\"ftp://x\"}")
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.data.rule").exists())
				.andExpect(jsonPath("$.data.url").exists());

		create(weekdaySeries("First", nextMonday, "1", "\"endMode\":\"NEVER\""));
		callAuthenticated(HttpMethod.POST, "/v1/fixed-events",
				weekdaySeries("Second", nextMonday, "1", "\"endMode\":\"COUNT\",\"count\":2"))
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.data.warnings[*]", hasItem("EVENT_OVERLAP")))
				.andExpect(jsonPath("$.data.overlapCheck.overlappingOccurrences").value(2))
				.andExpect(jsonPath("$.data.overlapCheck.checkedFrom").exists());
	}

	@Test
	void deletingOneDateFreesOnlyThatDateForSchedulingAndBusyTime() throws Exception {
		long id = create(weekdaySeries("Office", nextMonday, "1,2,3,4,5", "\"endMode\":\"NEVER\""));
		callAuthenticated(HttpMethod.POST, "/v1/tasks",
				"{\"title\":\"Study\",\"priority\":\"HIGH\",\"category\":\"STUDY\",\"estimatedDurationMinutes\":60}")
				.andExpect(status().isCreated());

		// 08:00-17:00 on every weekday is busy and availability is 08:00-17:00: nothing can be placed.
		String generateBody = "{\"windowStart\":\"" + at(nextMonday, 0) + "\",\"windowEnd\":\"" + at(nextMonday.plusDays(5), 0) + "\"}";
		callAuthenticated(HttpMethod.POST, "/v1/schedules/generate", generateBody).andExpect(status().isOk())
				.andExpect(jsonPath("$.data.sessions", hasSize(0)))
				.andExpect(jsonPath("$.data.unscheduledTasks", hasSize(1)));

		String cal = json(calendar(nextMonday, nextMonday.plusDays(7)));
		String wednesdayKey = JsonPath.read(cal, "$.data.fixedEvents[2].occurrenceKey");
		callAuthenticated(HttpMethod.DELETE, "/v1/fixed-events/" + id + "?scope=THIS_ONLY&occurrenceKey=" + wednesdayKey, null)
				.andExpect(status().isNoContent());
		calendar(nextMonday, nextMonday.plusDays(7)).andExpect(jsonPath("$.data.fixedEvents", hasSize(4)));

		// Only Wednesday is free now: Generate and the shared busy time (Common Time input) agree.
		String proposal = json(callAuthenticated(HttpMethod.POST, "/v1/schedules/generate", generateBody)
				.andExpect(status().isOk()).andExpect(jsonPath("$.data.sessions", hasSize(1))));
		Instant start = Instant.parse(JsonPath.read(proposal, "$.data.sessions[0].startAt"));
		assertThat(start.atZone(ZONE).toLocalDate()).isEqualTo(nextMonday.plusDays(2));
		assertThat(calendarApi.busyIntervals(currentUserId(), at(nextMonday.plusDays(2), 0), at(nextMonday.plusDays(3), 0)))
				.isEmpty();
		assertThat(calendarApi.busyIntervals(currentUserId(), at(nextMonday.plusDays(1), 0), at(nextMonday.plusDays(2), 0)))
				.hasSize(1);

		// A key that is not an occurrence is 404; a one-time event has no scope.
		callAuthenticated(HttpMethod.DELETE, "/v1/fixed-events/" + id + "?scope=THIS_ONLY&occurrenceKey=" + at(nextMonday, 9).atZone(ZONE).toOffsetDateTime(), null)
				.andExpect(status().isNotFound());
	}

	private Long currentUserId() {
		return jdbc.queryForObject("SELECT id FROM users WHERE email = 'caller@example.com'", Long.class);
	}

	@Test
	void editingAllKeepsThePastAndTheSeriesBeforeAFollowingSplit() throws Exception {
		LocalDate pastMonday = LocalDate.now(ZONE).minusDays(14).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
		long id = create(weekdaySeries("Old title", pastMonday, "1", "\"endMode\":\"NEVER\""));

		callAuthenticated(HttpMethod.PUT, "/v1/fixed-events/" + id,
				weekdaySeries("New title", pastMonday, "1", "\"endMode\":\"NEVER\""))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.id").value(id))
				.andExpect(jsonPath("$.data.pastSeriesId").isNumber());

		// The occurrence two weeks ago still has the old title; the first one still to come has the new one.
		String past = json(calendar(pastMonday, pastMonday.plusDays(1)));
		assertThat(JsonPath.<String>read(past, "$.data.fixedEvents[0].title")).isEqualTo("Old title");
		LocalDate upcoming = LocalDate.now(ZONE).plusDays(1).with(TemporalAdjusters.nextOrSame(DayOfWeek.MONDAY));
		calendar(upcoming, upcoming.plusDays(1)).andExpect(jsonPath("$.data.fixedEvents[0].title").value("New title"));

		// This and following: the series is cut at the chosen occurrence and the chosen one starts the new series.
		String cal = json(calendar(upcoming.plusWeeks(1), upcoming.plusWeeks(1).plusDays(1)));
		String key = JsonPath.read(cal, "$.data.fixedEvents[0].occurrenceKey");
		String body = weekdaySeries("Third", upcoming.plusWeeks(1), "1", "\"endMode\":\"NEVER\"")
				.replaceFirst("\\{\"title\"", "{\"scope\":\"THIS_AND_FOLLOWING\",\"occurrenceKey\":\"" + key + "\",\"title\"");
		callAuthenticated(HttpMethod.PUT, "/v1/fixed-events/" + id, body)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.id").value(org.hamcrest.Matchers.not((int) id)))
				.andExpect(jsonPath("$.data.pastSeriesId").value((int) id));
		calendar(upcoming, upcoming.plusDays(1)).andExpect(jsonPath("$.data.fixedEvents[0].title").value("New title"));
		calendar(upcoming.plusWeeks(1), upcoming.plusWeeks(1).plusDays(1))
				.andExpect(jsonPath("$.data.fixedEvents", hasSize(1)))
				.andExpect(jsonPath("$.data.fixedEvents[0].title").value("Third"));
	}

	@Test
	void aMovedOccurrenceSurvivesUntilTheRuleStopsGeneratingItAndPreviewWarnsFirst() throws Exception {
		long id = create(weekdaySeries("Office", nextMonday, "1,2", "\"endMode\":\"NEVER\""));
		String cal = json(calendar(nextMonday, nextMonday.plusDays(7)));
		String tuesdayKey = JsonPath.read(cal, "$.data.fixedEvents[1].occurrenceKey");
		String move = "{\"scope\":\"THIS_ONLY\",\"occurrenceKey\":\"" + tuesdayKey + "\",\"title\":\"Office\","
				+ "\"recurrenceType\":\"CUSTOM\",\"startAt\":\"" + at(nextMonday.plusDays(1), 10) + "\",\"endAt\":\""
				+ at(nextMonday.plusDays(1), 11) + "\"}";
		callAuthenticated(HttpMethod.PUT, "/v1/fixed-events/" + id, move).andExpect(status().isOk());
		calendar(nextMonday, nextMonday.plusDays(7)).andExpect(jsonPath("$.data.fixedEvents", hasSize(2)))
				.andExpect(jsonPath("$.data.fixedEvents[1].startAt").value(at(nextMonday.plusDays(1), 10).toString()))
				.andExpect(jsonPath("$.data.fixedEvents[1].occurrenceKey").value(tuesdayKey));

		// Mondays only: the Tuesday occurrence the change was attached to is gone, and the preview says so.
		String mondaysOnly = weekdaySeries("Office", nextMonday, "1", "\"endMode\":\"NEVER\"");
		callAuthenticated(HttpMethod.POST, "/v1/fixed-events/preview?fixedEventId=" + id, mondaysOnly)
				.andExpect(status().isOk()).andExpect(jsonPath("$.data.droppedExceptions").value(1));
		callAuthenticated(HttpMethod.PUT, "/v1/fixed-events/" + id, mondaysOnly)
				.andExpect(status().isOk()).andExpect(jsonPath("$.data.droppedExceptions").value(1));
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM fixed_event_exceptions", Integer.class)).isZero();
	}

	@Test
	void aCountSeriesDoesNotAddAMakeUpOccurrenceForADeletedOne() throws Exception {
		long id = create(weekdaySeries("Three", nextMonday, "1,3,5", "\"endMode\":\"COUNT\",\"count\":3"));
		String cal = json(calendar(nextMonday, nextMonday.plusDays(21)));
		assertThat((List<?>) JsonPath.read(cal, "$.data.fixedEvents")).hasSize(3);
		String key = JsonPath.read(cal, "$.data.fixedEvents[1].occurrenceKey");
		callAuthenticated(HttpMethod.DELETE, "/v1/fixed-events/" + id + "?scope=THIS_ONLY&occurrenceKey=" + key, null)
				.andExpect(status().isNoContent());
		calendar(nextMonday, nextMonday.plusDays(21)).andExpect(jsonPath("$.data.fixedEvents", hasSize(2)));
	}
}
