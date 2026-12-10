package group16.webapp.modules.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import group16.webapp.modules.availability.api.RecurrenceType;
import group16.webapp.modules.availability.entity.AvailabilityRuleEntity;
import group16.webapp.modules.availability.entity.FixedEventEntity;
import group16.webapp.modules.availability.repository.AvailabilityRuleRepository;
import group16.webapp.modules.availability.repository.FixedEventRepository;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.json.JsonMapper;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * {@code POST /v1/groups/{id}/availability/common-times} through the real API (H2, real JWTs) with the real
 * calendar and availability modules: mixed member timezones, DST gaps and repeated hours, fixed-event busy time,
 * the public JSON shape (no private reason) and access errors.
 */
class GroupCommonTimesControllerTests extends AuthenticatedMvcTest {

	@Autowired
	private UserRepository userRepository;
	@Autowired
	private JwtService jwtService;
	@Autowired
	private TeamGroupRepository groupRepository;
	@Autowired
	private GroupMemberRepository memberRepository;
	@Autowired
	private AvailabilityRuleRepository ruleRepository;
	@Autowired
	private FixedEventRepository fixedEventRepository;
	@Autowired
	private JdbcTemplate jdbc;

	private final List<Long> extraUserIds = new ArrayList<>();
	private final List<Long> ruleIds = new ArrayList<>();
	private final List<Long> eventIds = new ArrayList<>();

	private User hanoi;
	private User newYork;
	private User former;
	private TeamGroup group;

	@BeforeEach
	void seed() {
		hanoi = newUser("hanoi@example.com", "Asia/Ho_Chi_Minh");
		newYork = newUser("ny@example.com", "America/New_York");
		former = newUser("former@example.com", "Asia/Ho_Chi_Minh");
		group = groupRepository.save(new TeamGroup(hanoi.getId(), "Team", "seeded"));
		addMember(hanoi, GroupRole.LEADER);
		addMember(newYork, GroupRole.MEMBER);
		GroupMember formerMembership = addMember(former, GroupRole.MEMBER);
		jdbc.update("UPDATE group_members SET status = 'INACTIVE', left_at = ? WHERE id = ?",
				Timestamp.from(formerMembership.getJoinedAt().plusSeconds(1)), formerMembership.getId());
	}

	@AfterEach
	void cleanUp() {
		fixedEventRepository.deleteAllById(eventIds);
		ruleRepository.deleteAllById(ruleIds);
		memberRepository.deleteAllInBatch();
		groupRepository.deleteAllInBatch();
		userRepository.deleteAllById(extraUserIds);
		eventIds.clear();
		ruleIds.clear();
		extraUserIds.clear();
	}

	@Test
	void membersInDifferentTimezonesAreEvaluatedInTheirOwnZoneAndShownInTheCallersZone() throws Exception {
		// Monday 09:00-12:00 local for both: Hanoi 02:00-05:00Z, New York (EST) 14:00-17:00Z.
		rule(hanoi, 1, "09:00", "12:00");
		rule(newYork, 1, "09:00", "12:00");

		call(hanoi, body("2026-12-07", "2026-12-07", 60, null, hanoi, newYork))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.timezone").value("Asia/Ho_Chi_Minh"))
				.andExpect(jsonPath("$.data.participantCount").value(2))
				.andExpect(jsonPath("$.data.exactTotal").value(0))
				.andExpect(jsonPath("$.data.alternativeTotal").value(2))
				.andExpect(jsonPath("$.data.alternativeClusters[0].startAt").value("2026-12-07T02:00:00Z"))
				.andExpect(jsonPath("$.data.alternativeClusters[0].availableCount").value(1))
				.andExpect(jsonPath("$.data.alternativeClusters[0].participants[0].userId").value(hanoi.getId()))
				.andExpect(jsonPath("$.data.alternativeClusters[0].participants[0].status").value("AVAILABLE"))
				.andExpect(jsonPath("$.data.alternativeClusters[0].participants[1].status").value("UNCONFIRMED"))
				.andExpect(jsonPath("$.data.alternativeClusters[0].times[0].utcOffset").value("+07:00"))
				.andExpect(jsonPath("$.data.alternativeClusters[1].startAt").value("2026-12-07T14:00:00Z"));
	}

	@Test
	void commonOverlapAcrossZonesIsOneClusterRankedFirst() throws Exception {
		// Hanoi Sunday 21:00-23:30 = 14:00-16:30Z; New York Sunday 09:00-12:00 = 14:00-17:00Z.
		rule(hanoi, 7, "21:00", "23:30");
		rule(newYork, 7, "09:00", "12:00");

		call(hanoi, body("2026-12-06", "2026-12-06", 60, null, hanoi, newYork))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.alternativeClusters[0].availableCount").value(2))
				.andExpect(jsonPath("$.data.alternativeClusters[0].startAt").value("2026-12-06T14:00:00Z"))
				.andExpect(jsonPath("$.data.alternativeClusters[0].times.length()").value(7));
	}

	@Test
	void springForwardGapIsReportedAndTheRealElapsedDurationIsKept() throws Exception {
		// New York 2027-03-14 (Sunday): 02:00-03:00 does not exist; 01:00 EST = 06:00Z, 04:00 EDT = 08:00Z.
		rule(newYork, 7, "01:00", "04:00");

		call(newYork, body("2027-03-14", "2027-03-14", 120, "02:30", newYork))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.exactResults[0].timeStatus").value("NONEXISTENT"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences.length()").value(0))
				.andExpect(jsonPath("$.data.exactResults[0].availableCount").value(0));
		// A 120-minute slot fits the declared range exactly once, a 125-minute slot does not.
		call(newYork, body("2027-03-14", "2027-03-14", 120, "01:00", newYork))
				.andExpect(jsonPath("$.data.exactResults[0].timeStatus").value("VALID"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences[0].startAt").value("2027-03-14T06:00:00Z"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences[0].endAt").value("2027-03-14T08:00:00Z"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences[0].utcOffset").value("-05:00"))
				.andExpect(jsonPath("$.data.exactResults[0].availableCount").value(1));
		call(newYork, body("2027-03-14", "2027-03-14", 125, "01:00", newYork))
				.andExpect(jsonPath("$.data.exactResults[0].availableCount").value(0))
				.andExpect(jsonPath("$.data.alternativeTotal").value(0));
	}

	@Test
	void fallBackRepeatedLocalTimeHasTwoOccurrences() throws Exception {
		// New York 2026-11-01 (Sunday): 00:30 EDT = 04:30Z, 02:30 EST = 07:30Z -> three real hours.
		rule(newYork, 7, "00:30", "02:30");

		call(newYork, body("2026-11-01", "2026-11-01", 60, "01:30", newYork))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.exactResults[0].timeStatus").value("AMBIGUOUS"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences.length()").value(2))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences[0].occurrence").value("FIRST"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences[0].utcOffset").value("-04:00"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences[0].startAt").value("2026-11-01T05:30:00Z"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences[1].occurrence").value("SECOND"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences[1].utcOffset").value("-05:00"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences[1].startAt").value("2026-11-01T06:30:00Z"))
				.andExpect(jsonPath("$.data.exactResults[0].occurrences[1].availableCount").value(1));
	}

	@Test
	void fixedEventIsBusyAndTouchingBoundariesStayAvailable() throws Exception {
		rule(hanoi, 1, "09:00", "12:00");
		// Busy 10:00-11:00 Hanoi = 03:00-04:00Z.
		fixedEvent(hanoi, Instant.parse("2026-12-07T03:00:00Z"), Instant.parse("2026-12-07T04:00:00Z"));

		call(hanoi, body("2026-12-07", "2026-12-07", 60, null, hanoi))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.alternativeClusters.length()").value(2))
				.andExpect(jsonPath("$.data.alternativeClusters[0].startAt").value("2026-12-07T02:00:00Z"))
				.andExpect(jsonPath("$.data.alternativeClusters[0].times.length()").value(1))
				.andExpect(jsonPath("$.data.alternativeClusters[1].startAt").value("2026-12-07T04:00:00Z"));
	}

	@Test
	void memberWithoutRulesIsUnconfirmedAndNeverCountedAvailable() throws Exception {
		rule(hanoi, 1, "09:00", "12:00");

		call(hanoi, body("2026-12-07", "2026-12-07", 60, null, hanoi, newYork))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.alternativeClusters[0].availableCount").value(1))
				.andExpect(jsonPath("$.data.alternativeClusters[0].participants[1].status").value("UNCONFIRMED"));
	}

	@Test
	void responseHasOnlyThePublicKeysAndNoPrivateReason() throws Exception {
		rule(hanoi, 1, "09:00", "12:00");
		fixedEvent(hanoi, Instant.parse("2026-12-07T04:00:00Z"), Instant.parse("2026-12-07T05:00:00Z"));

		String json = call(hanoi, body("2026-12-07", "2026-12-07", 60, "09:00", hanoi, newYork))
				.andExpect(status().isOk()).andReturn().getResponse().getContentAsString();

		Map<?, ?> data = (Map<?, ?>) JsonMapper.builder().build().readValue(json, Map.class).get("data");
		assertThat(keys(data)).containsExactlyInAnyOrder("timezone", "participantCount", "exactTotal",
				"alternativeTotal", "exactPage", "alternativePage", "exactResults", "alternativeClusters");
		Map<?, ?> exact = (Map<?, ?>) ((List<?>) data.get("exactResults")).getFirst();
		assertThat(keys(exact)).containsExactlyInAnyOrder("date", "localTime", "timeStatus", "availableCount",
				"satisfiesRequired", "occurrences");
		Map<?, ?> occurrence = (Map<?, ?>) ((List<?>) exact.get("occurrences")).getFirst();
		assertThat(keys(occurrence)).containsExactlyInAnyOrder("occurrence", "utcOffset", "startAt", "endAt",
				"availableCount", "satisfiesRequired", "participants");
		Map<?, ?> cluster = (Map<?, ?>) ((List<?>) data.get("alternativeClusters")).getFirst();
		assertThat(keys(cluster)).containsExactlyInAnyOrder("startAt", "endAt", "availableCount",
				"satisfiesRequired", "participants", "times");
		assertThat(keys(((List<?>) cluster.get("times")).getFirst()))
				.containsExactlyInAnyOrder("startAt", "endAt", "utcOffset");
		assertThat(keys(((List<?>) cluster.get("participants")).getFirst()))
				.containsExactlyInAnyOrder("userId", "status");
		assertThat(json).doesNotContain("BUSY", "UNKNOWN", "OUTSIDE_DECLARED_HOURS", "Private");
	}

	@Test
	void duplicateIdsAreCountedOnce() throws Exception {
		rule(hanoi, 1, "09:00", "12:00");

		call(hanoi, body("2026-12-07", "2026-12-07", 60, null, hanoi, hanoi, hanoi))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.participantCount").value(1))
				.andExpect(jsonPath("$.data.alternativeClusters[0].participants.length()").value(1));
	}

	// ---------- errors ----------

	@Test
	void formerMemberAsCallerIsForbidden() throws Exception {
		call(former, body("2026-12-07", "2026-12-07", 60, null, hanoi))
				.andExpect(status().isForbidden())
				.andExpect(jsonPath("$.code").value("FORBIDDEN"));
	}

	@Test
	void formerMemberOrOutsiderAsParticipantRejectsTheWholeRequest() throws Exception {
		User outsider = newUser("outsider@example.com", null);

		call(hanoi, body("2026-12-07", "2026-12-07", 60, null, hanoi, former))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		call(hanoi, body("2026-12-07", "2026-12-07", 60, null, hanoi, outsider))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
	}

	@Test
	void anonymousIs401AndMissingGroupIs404() throws Exception {
		mockMvc.perform(post(uri(group.getId())).contentType(MediaType.APPLICATION_JSON)
						.content(body("2026-12-07", "2026-12-07", 60, null, hanoi)))
				.andExpect(status().isUnauthorized());
		mockMvc.perform(post(uri(group.getId() + 1000)).contentType(MediaType.APPLICATION_JSON)
						.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(hanoi).value())
						.content(body("2026-12-07", "2026-12-07", 60, null, hanoi)))
				.andExpect(status().isNotFound());
	}

	@Test
	void boundsAndShapeAreValidated() throws Exception {
		call(hanoi, body("2026-12-07", "2027-01-06", 60, null, hanoi))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_TIME_RANGE"));
		call(hanoi, body("2026-12-07", "2026-12-06", 60, null, hanoi))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_TIME_RANGE"));
		call(hanoi, body("2026-12-07", "2027-01-05", 60, null, hanoi)).andExpect(status().isOk());
		call(hanoi, body("2026-12-07", "2026-12-07", 14, null, hanoi))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		call(hanoi, body("2026-12-07", "2026-12-07", 481, null, hanoi))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		call(hanoi, body("2026-12-07", "2026-12-07", 15, null, hanoi)).andExpect(status().isOk());
		call(hanoi, body("2026-12-07", "2026-12-07", 480, null, hanoi)).andExpect(status().isOk());
		call(hanoi, "{\"startDate\":\"2026-12-07\",\"endDate\":\"2026-12-07\",\"durationMinutes\":60,"
				+ "\"participantIds\":[]}")
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		call(hanoi, "{\"startDate\":\"not-a-date\",\"endDate\":\"2026-12-07\",\"durationMinutes\":60,"
				+ "\"participantIds\":[1]}")
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		call(hanoi, "{\"startDate\":\"2026-12-07\",\"endDate\":\"2026-12-07\",\"durationMinutes\":60,"
				+ "\"participantIds\":[" + hanoi.getId() + "],\"requiredParticipantIds\":[" + newYork.getId() + "]}")
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		call(hanoi, "{\"startDate\":\"2026-12-07\",\"endDate\":\"2026-12-07\",\"durationMinutes\":60,"
				+ "\"participantIds\":[" + hanoi.getId() + "],\"dailyWindows\":[{\"start\":\"10:00\",\"end\":\"09:00\"}]}")
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		call(hanoi, "{\"startDate\":\"2026-12-07\",\"endDate\":\"2026-12-07\",\"durationMinutes\":60,"
				+ "\"participantIds\":[" + hanoi.getId() + "],\"exactPage\":-1}")
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
	}

	// ---------- helpers ----------

	private ResultActions call(User caller, String json) throws Exception {
		return mockMvc.perform(post(uri(group.getId())).contentType(MediaType.APPLICATION_JSON)
				.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(caller).value())
				.content(json));
	}

	private static String uri(Long groupId) {
		return "/v1/groups/" + groupId + "/availability/common-times";
	}

	private static String body(String start, String end, int minutes, String preferredTime, User... participants) {
		String ids = java.util.Arrays.stream(participants).map(u -> String.valueOf(u.getId()))
				.collect(Collectors.joining(","));
		return "{\"startDate\":\"" + start + "\",\"endDate\":\"" + end + "\",\"durationMinutes\":" + minutes
				+ ",\"participantIds\":[" + ids + "]"
				+ (preferredTime == null ? "" : ",\"preferredTime\":\"" + preferredTime + "\"") + "}";
	}

	private void rule(User user, int dayOfWeek, String from, String to) {
		AvailabilityRuleEntity rule = new AvailabilityRuleEntity();
		rule.setUserId(user.getId());
		rule.setDayOfWeek((short) dayOfWeek);
		rule.setStartTime(LocalTime.parse(from));
		rule.setEndTime(LocalTime.parse(to));
		rule.setActive(true);
		ruleIds.add(ruleRepository.saveAndFlush(rule).getId());
	}

	private void fixedEvent(User user, Instant start, Instant end) {
		FixedEventEntity event = new FixedEventEntity();
		event.setUserId(user.getId());
		event.setTitle("Private event");
		event.setRecurrenceType(RecurrenceType.ONCE);
		event.setStartAt(start);
		event.setEndAt(end);
		eventIds.add(fixedEventRepository.saveAndFlush(event).getId());
	}

	private User newUser(String email, String timezone) {
		User unsaved = new User(email, "$2a$10$hash", "User " + email, timezone);
		// Whole-day planning window: these tests declare hours outside the 08:00-18:00 default (SCH-PW).
		unsaved.updatePlanningWindow(LocalTime.MIDNIGHT, LocalTime.of(23, 59, 59));
		User user = userRepository.save(unsaved);
		extraUserIds.add(user.getId());
		return user;
	}

	private GroupMember addMember(User user, GroupRole role) {
		return memberRepository.save(new GroupMember(group.getId(), user.getId(), role,
				Instant.now().truncatedTo(ChronoUnit.MILLIS)));
	}

	private static Set<String> keys(Object jsonObject) {
		return ((Map<?, ?>) jsonObject).keySet().stream().map(String::valueOf).collect(Collectors.toSet());
	}
}
