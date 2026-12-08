package group16.webapp.modules.groupevent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Shared group events through the real API (H2, real JWTs, real Calendar and availability): authorization, the
 * reviewed-availability check, idempotent creation, respond and its conflict recheck, cancellation, the Calendar and
 * busy projection, leadership transfer, membership removal and the public JSON shape.
 */
class GroupEventControllerTests extends AuthenticatedMvcTest {

	private static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

	@Autowired private UserRepository userRepository;
	@Autowired private JwtService jwtService;
	@Autowired private TeamGroupRepository groupRepository;
	@Autowired private GroupMemberRepository memberRepository;
	@Autowired private AvailabilityRuleRepository ruleRepository;
	@Autowired private FixedEventRepository fixedEventRepository;
	@Autowired private JdbcTemplate jdbc;

	private final List<Long> extraUserIds = new ArrayList<>();
	private final List<Long> ruleIds = new ArrayList<>();
	private final List<Long> fixedIds = new ArrayList<>();

	private User leader;
	private User m1;
	private User m2;
	private User m3;
	private User outsider;
	private User former;
	private TeamGroup group;
	private Instant start;
	private Instant end;

	@BeforeEach
	void seed() {
		leader = newUser("leader@example.com");
		m1 = newUser("m1@example.com");
		m2 = newUser("m2@example.com");
		m3 = newUser("m3@example.com");
		outsider = newUser("outsider@example.com");
		former = newUser("former@example.com");
		group = groupRepository.save(new TeamGroup(leader.getId(), "Team", "seeded"));
		addMember(leader, GroupRole.LEADER);
		addMember(m1, GroupRole.MEMBER);
		addMember(m2, GroupRole.MEMBER);
		addMember(m3, GroupRole.MEMBER);
		GroupMember formerMembership = addMember(former, GroupRole.MEMBER);
		jdbc.update("UPDATE group_members SET status = 'INACTIVE', left_at = ? WHERE id = ?",
				java.sql.Timestamp.from(formerMembership.getJoinedAt().plusSeconds(1)), formerMembership.getId());
		openAllWeek(m1);
		openAllWeek(m2);
		start = LocalDate.now(ZONE).plusDays(2).atTime(10, 0).atZone(ZONE).toInstant();
		end = start.plus(1, ChronoUnit.HOURS);
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM group_invitations");
		jdbc.update("DELETE FROM group_event_requests");
		jdbc.update("DELETE FROM group_event_invitees");
		jdbc.update("DELETE FROM group_events");
		jdbc.update("DELETE FROM notifications");
		fixedEventRepository.deleteAllById(fixedIds);
		ruleRepository.deleteAllById(ruleIds);
		memberRepository.deleteAllInBatch();
		groupRepository.deleteAllInBatch();
		userRepository.deleteAllById(extraUserIds);
		fixedIds.clear();
		ruleIds.clear();
		extraUserIds.clear();
	}

	// ---------- create ----------

	@Test
	void leaderCreatesAnEventWithPendingInviteesAndNotifiesThem() throws Exception {
		call(leader, post(createUri()), createBody("Planning", "Agenda", "https://example.com/doc", true, m1, m2))
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.data.title").value("Planning"))
				.andExpect(jsonPath("$.data.description").value("Agenda"))
				.andExpect(jsonPath("$.data.url").value("https://example.com/doc"))
				.andExpect(jsonPath("$.data.contentVisible").value(true))
				.andExpect(jsonPath("$.data.canManage").value(true))
				.andExpect(jsonPath("$.data.status").value("SCHEDULED"))
				.andExpect(jsonPath("$.data.organizerUserId").value(leader.getId()))
				.andExpect(jsonPath("$.data.invitees.length()").value(2))
				.andExpect(jsonPath("$.data.invitees[0].response").value("PENDING"))
				.andExpect(jsonPath("$.data.myResponse").doesNotExist());

		assertThat(notificationCount("GROUP_EVENT_INVITED", m1)).isEqualTo(1);
		assertThat(notificationCount("GROUP_EVENT_INVITED", m2)).isEqualTo(1);
		assertThat(notificationCount("GROUP_EVENT_INVITED", leader)).isZero();
	}

	@Test
	void onlyTheCurrentLeaderCanCreate() throws Exception {
		for (User caller : List.of(m1, outsider, former)) {
			call(caller, post(createUri()), createBody("Planning", null, null, false, m1))
					.andExpect(status().isForbidden());
		}
		assertThat(eventCount()).isZero();
	}

	@Test
	void foreignOrFormerInviteeRejectsTheWholeRequest() throws Exception {
		call(leader, post(createUri()), createBody("Planning", null, null, true, m1, outsider))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		call(leader, post(createUri()), createBody("Planning", null, null, true, m1, former))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		assertThat(eventCount()).isZero();
		assertThat(requestRows()).isZero();
	}

	@Test
	void changedAvailabilityReturnsTheCurrentPublicResultEvenWithConfirmPartial() throws Exception {
		// The Leader reviewed both as AVAILABLE; m2 has since got a fixed event over the slot.
		String body = createBody("Planning", null, null, false, m1, m2);
		fixedEvent(m2, start.minusSeconds(600), end.plusSeconds(600));

		for (boolean confirmPartial : new boolean[] {false, true}) {
			call(leader, post(createUri()), body.replace("\"confirmPartial\":false", "\"confirmPartial\":" + confirmPartial)
					.replace("\"idempotencyKey\":\"", "\"idempotencyKey\":\"" + confirmPartial))
					.andExpect(status().isConflict())
					.andExpect(jsonPath("$.code").value("DATA_CONFLICT"))
					.andExpect(jsonPath("$.data.reason").value("AVAILABILITY_CHANGED"))
					.andExpect(jsonPath("$.data.slot.availableCount").value(1))
					.andExpect(jsonPath("$.data.slot.participants[1].userId").value(m2.getId()))
					.andExpect(jsonPath("$.data.slot.participants[1].status").value("UNCONFIRMED"));
		}
		assertThat(eventCount()).isZero();
		assertThat(requestRows()).as("a rejected request does not use the key").isZero();
	}

	@Test
	void aPartialResultIsSentOnlyAfterExplicitConfirmationOfThatResult() throws Exception {
		fixedEvent(m2, start.minusSeconds(600), end.plusSeconds(600));
		String partial = createBody("Planning", null, null, false, Map.of(m1, "AVAILABLE", m2, "UNCONFIRMED"), "k-partial-0123456789");

		call(leader, post(createUri()), partial)
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.data.reason").value("PARTIAL_NOT_CONFIRMED"))
				.andExpect(jsonPath("$.data.slot.availableCount").value(1));
		assertThat(eventCount()).isZero();
		call(leader, post(createUri()), partial.replace("\"confirmPartial\":false", "\"confirmPartial\":true"))
				.andExpect(status().isCreated());
		assertThat(eventCount()).isEqualTo(1);
	}

	@Test
	void theSameKeyAndRequestReturnsTheOriginalEventEvenAfterTheRosterChanged() throws Exception {
		String body = createBody("Planning", "Agenda", null, true, m1, m2);
		long id = createdId(call(leader, post(createUri()), body).andExpect(status().isCreated()));

		call(leader, delete("/v1/groups/" + group.getId() + "/members/" + m2.getId()), null)
				.andExpect(status().isNoContent());
		call(leader, post(createUri()), body)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.id").value(id));

		assertThat(eventCount()).isEqualTo(1);
		assertThat(notificationCount("GROUP_EVENT_INVITED", m1)).isEqualTo(1);
	}

	@Test
	void theSameKeyWithADifferentRequestIsRejectedAndAReplayNeedsTheCurrentLeader() throws Exception {
		String body = createBody("Planning", null, null, true, m1);
		call(leader, post(createUri()), body).andExpect(status().isCreated());

		call(leader, post(createUri()), body.replace("Planning", "Other title"))
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.data.reason").value("IDEMPOTENCY_KEY_REUSED"));
		call(m1, post(createUri()), body).andExpect(status().isForbidden());
		assertThat(eventCount()).isEqualTo(1);
	}

	@Test
	void aRejectedCreateDoesNotUseTheKeyAndTheCorrectedRequestIsCreated() throws Exception {
		String stale = createBody("Planning", null, null, true, Map.of(m1, "UNCONFIRMED", m2, "AVAILABLE"), "k-same-key-0123456789");
		String fixed = createBody("Planning", null, null, true, Map.of(m1, "AVAILABLE", m2, "AVAILABLE"), "k-same-key-0123456789");

		call(leader, post(createUri()), stale).andExpect(status().isConflict())
				.andExpect(jsonPath("$.data.reason").value("AVAILABILITY_CHANGED"));
		call(leader, post(createUri()), fixed).andExpect(status().isCreated());

		assertThat(eventCount()).isEqualTo(1);
		assertThat(requestRows()).isEqualTo(1);
	}

	@Test
	void invalidContentAndTimesAreRejectedWithoutSideEffects() throws Exception {
		call(leader, post(createUri()), createBody("  ", null, null, true, m1)).andExpect(status().isBadRequest());
		call(leader, post(createUri()), createBody("Planning", null, "javascript:alert(1)", true, m1))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		call(leader, post(createUri()), createBody("Planning", null, "ftp://example.com/x", true, m1))
				.andExpect(status().isBadRequest());
		call(leader, post(createUri()), createBody("Planning", "bad\u0007text", null, true, m1))
				.andExpect(status().isBadRequest());
		call(leader, post(createUri()), createBody("Planning", null, null, true, m1)
				.replace(end.toString(), start.toString())).andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_TIME_RANGE"));
		call(leader, post(createUri()), createBody("Planning", null, null, true, m1)
				.replace(start.toString(), start.minus(3, ChronoUnit.DAYS).toString())
				.replace(end.toString(), start.minus(3, ChronoUnit.DAYS).plus(1, ChronoUnit.HOURS).toString()))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_TIME_RANGE"));
		call(leader, post(createUri()), createBody("Planning", null, null, true, m1)
				.replace(end.toString(), start.plus(9, ChronoUnit.HOURS).toString()))
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_TIME_RANGE"));
		assertThat(eventCount()).isZero();
		assertThat(requestRows()).isZero();
	}

	// ---------- respond and the projection ----------

	@Test
	void acceptedEventsAppearOnTheCalendarAndReserveBusyTimeButPendingAndDeclinedDoNot() throws Exception {
		long id = createdId(call(leader, post(createUri()), createBody("Planning", "Agenda", null, true, m1, m2)));

		assertThat(busyIntervalsOf(m1)).isEmpty();
		calendar(m1).andExpect(jsonPath("$.data.groupEvents.length()").value(0));

		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}")
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.myResponse").value("ACCEPTED"))
				.andExpect(jsonPath("$.data.canManage").value(false))
				.andExpect(jsonPath("$.data.invitees").doesNotExist());
		call(m2, post(respondUri(id)), "{\"decision\":\"DECLINE\"}").andExpect(status().isOk());

		calendar(m1).andExpect(jsonPath("$.data.groupEvents.length()").value(1))
				.andExpect(jsonPath("$.data.groupEvents[0].eventId").value(id))
				.andExpect(jsonPath("$.data.groupEvents[0].title").value("Planning"))
				.andExpect(jsonPath("$.data.groupEvents[0].groupId").value(group.getId()));
		calendar(m2).andExpect(jsonPath("$.data.groupEvents.length()").value(0));
		assertThat(busyIntervalsOf(m1)).containsExactly(start + "/" + end);
		assertThat(busyIntervalsOf(m2)).isEmpty();
		// Common Time sees only the time range: m1 is UNCONFIRMED at the slot, m2 AVAILABLE.
		String common = call(leader, post("/v1/groups/" + group.getId() + "/availability/common-times"),
				"{\"startDate\":\"" + start.atZone(ZONE).toLocalDate() + "\",\"endDate\":\""
						+ start.atZone(ZONE).toLocalDate() + "\",\"durationMinutes\":60,\"participantIds\":["
						+ m1.getId() + "," + m2.getId() + "],\"preferredTime\":\"10:00\"}")
				.andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
		assertThat(common).contains("\"availableCount\":1");
		assertThat(common).doesNotContain("Planning", "Agenda");
		assertThat(notificationCount("GROUP_EVENT_RESPONDED", leader)).isEqualTo(2);
	}

	/** Audit TGE-11 (TV1 2026-12-08): ACCEPT only before the start; DECLINE stays possible until the end. */
	@Test
	void acceptIsRejectedOnceTheEventHasStartedWhileDeclineStillWorks() throws Exception {
		long id = createdId(call(leader, post(createUri()), createBody("Planning", null, null, true, m1, m2)));
		call(m2, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());
		jdbc.update("UPDATE group_events SET start_at = ?, end_at = ? WHERE id = ?",
				java.sql.Timestamp.from(Instant.now().minus(10, ChronoUnit.MINUTES)),
				java.sql.Timestamp.from(Instant.now().plus(50, ChronoUnit.MINUTES)), id);

		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}")
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"))
				.andExpect(jsonPath("$.data.reason").value("EVENT_STARTED"));
		assertThat(invitationResponse(id, m1)).isEqualTo("PENDING");
		assertThat(busyIntervalsOf(m1)).isEmpty();

		// Repeating an ACCEPT given before the start is still a no-op, and DECLINE works until the end.
		call(m2, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());
		call(m1, post(respondUri(id)), "{\"decision\":\"DECLINE\"}").andExpect(status().isOk());
		call(m2, post(respondUri(id)), "{\"decision\":\"DECLINE\"}").andExpect(status().isOk());
		assertThat(invitationResponse(id, m1)).isEqualTo("DECLINED");
		assertThat(invitationResponse(id, m2)).isEqualTo("DECLINED");
		call(m2, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}")
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.data.reason").value("EVENT_STARTED"));
	}

	/**
	 * Audit TGE-03 (TV1 2026-12-08): when the LEADER leaves as the last ACTIVE member, the group's events that have
	 * not ended are cancelled (no notifications) and the LEADER's pending group invitations are revoked; an event
	 * that has already ended is kept as it was.
	 */
	@Test
	void lastMemberLeavingCancelsOpenEventsAndRevokesInvitations() throws Exception {
		long open = createdId(call(leader, post(createUri()), createBody("Planning", null, null, true, m1)));
		long ended = createdId(call(leader, post(createUri()), createBody("Retro", null, null, true, m1)));
		jdbc.update("UPDATE group_events SET start_at = ?, end_at = ? WHERE id = ?",
				java.sql.Timestamp.from(Instant.now().minus(2, ChronoUnit.HOURS)),
				java.sql.Timestamp.from(Instant.now().minus(1, ChronoUnit.HOURS)), ended);
		call(leader, post("/v1/groups/" + group.getId() + "/invitations"),
				"{\"email\":\"outsider@example.com\"}").andExpect(status().isCreated());
		for (User member : List.of(m1, m2, m3)) {
			call(member, delete("/v1/groups/" + group.getId() + "/members/" + member.getId()), null)
					.andExpect(status().isNoContent());
		}
		assertThat(jdbc.queryForObject("SELECT status FROM group_events WHERE id = ?", String.class, open))
				.as("members leaving keep the event").isEqualTo("SCHEDULED");
		int cancelledNotices = notificationCount("GROUP_EVENT_CANCELLED", m1);

		call(leader, delete("/v1/groups/" + group.getId() + "/members/" + leader.getId()), null)
				.andExpect(status().isNoContent());

		assertThat(jdbc.queryForObject("SELECT status FROM group_events WHERE id = ?", String.class, open))
				.isEqualTo("CANCELLED");
		assertThat(jdbc.queryForObject("SELECT status FROM group_events WHERE id = ?", String.class, ended))
				.isEqualTo("SCHEDULED");
		assertThat(jdbc.queryForObject("SELECT status FROM group_invitations WHERE group_id = ?", String.class,
				group.getId())).isEqualTo("REVOKED");
		assertThat(notificationCount("GROUP_EVENT_CANCELLED", m1)).isEqualTo(cancelledNotices);
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM group_members WHERE group_id = ? AND status = 'ACTIVE'",
				Integer.class, group.getId())).isZero();
	}

	@Test
	void declineThenAcceptAgainAndRepeatedDecisionsAreSafe() throws Exception {
		long id = createdId(call(leader, post(createUri()), createBody("Planning", null, null, true, m1)));

		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());
		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());
		assertThat(notificationCount("GROUP_EVENT_RESPONDED", leader)).as("a repeated decision is a no-op").isEqualTo(1);
		call(m1, post(respondUri(id)), "{\"decision\":\"DECLINE\"}").andExpect(status().isOk());
		assertThat(busyIntervalsOf(m1)).isEmpty();
		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());
		assertThat(busyIntervalsOf(m1)).hasSize(1);
	}

	@Test
	void acceptanceRechecksConflictsAndLeavesTheInvitationPending() throws Exception {
		long id = createdId(call(leader, post(createUri()), createBody("Planning", null, null, true, m1, m2)));
		fixedEvent(m1, start.plusSeconds(1800), end.plusSeconds(1800));

		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}")
				.andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"))
				.andExpect(jsonPath("$.data.reason").value("BUSY_CONFLICT"));
		call(m1, get("/v1/group-events/" + id), null).andExpect(jsonPath("$.data.myResponse").value("PENDING"));
		assertThat(notificationCount("GROUP_EVENT_RESPONDED", leader)).isZero();
	}

	@Test
	void anAcceptedEventConflictsWithAnotherEventAcceptedForTheSameTime() throws Exception {
		long first = createdId(call(leader, post(createUri()), createBody("First", null, null, true, m1)));
		long second = createdId(call(leader, post(createUri()),
				createBody("Second", null, null, true, Map.of(m1, "AVAILABLE"), "k-second-0123456789ab")));
		call(m1, post(respondUri(first)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());

		call(m1, post(respondUri(second)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isConflict());
	}

	@Test
	void onlyAnInviteeWithGroupAccessCanRespond() throws Exception {
		long id = createdId(call(leader, post(createUri()), createBody("Planning", null, null, true, m1)));

		call(m3, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isForbidden());
		call(leader, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isForbidden());
		call(outsider, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isForbidden());
		call(m1, post(respondUri(id + 99)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isNotFound());
		call(m1, post(respondUri(id)), "{\"decision\":\"MAYBE\"}").andExpect(status().isBadRequest());
	}

	// ---------- cancel ----------

	@Test
	void cancellationReleasesEveryReservationAndNotifiesTheInvitees() throws Exception {
		long id = createdId(call(leader, post(createUri()), createBody("Planning", null, null, true, m1, m2)));
		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());
		assertThat(busyIntervalsOf(m1)).hasSize(1);

		call(m1, post(cancelUri(id)), null).andExpect(status().isForbidden());
		call(leader, post(cancelUri(id)), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.status").value("CANCELLED"));
		call(leader, post(cancelUri(id)), null).andExpect(status().isOk());

		assertThat(busyIntervalsOf(m1)).isEmpty();
		calendar(m1).andExpect(jsonPath("$.data.groupEvents.length()").value(0));
		assertThat(notificationCount("GROUP_EVENT_CANCELLED", m1)).isEqualTo(1);
		assertThat(notificationCount("GROUP_EVENT_CANCELLED", m2)).isEqualTo(1);
		call(m2, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isConflict());
	}

	/** Audit TGE-07: Vietnamese texts like the other notifications, without the event title or raw UTC instants. */
	@Test
	void notificationTextsAreVietnameseWithoutTitleOrRawInstants() throws Exception {
		long id = createdId(call(leader, post(createUri()), createBody("Planning", "Agenda", null, true, m1)));
		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());
		call(leader, post(cancelUri(id)), null).andExpect(status().isOk());

		List<Map<String, Object>> rows = jdbc.queryForList("SELECT type, title, content FROM notifications "
				+ "WHERE type LIKE 'GROUP_EVENT_%' AND user_id IN (?, ?) ORDER BY id", m1.getId(), leader.getId());
		assertThat(rows).extracting(r -> r.get("type") + "|" + r.get("title") + "|" + r.get("content"))
				.containsExactly(
						"GROUP_EVENT_INVITED|Bạn được mời tham gia sự kiện nhóm|Trưởng nhóm vừa mời bạn tham gia "
								+ "một sự kiện nhóm. Hãy mở sự kiện để xem thời gian và phản hồi.",
						"GROUP_EVENT_RESPONDED|Có phản hồi sự kiện nhóm|Một thành viên đã chấp nhận lời mời tham gia "
								+ "sự kiện nhóm.",
						"GROUP_EVENT_CANCELLED|Sự kiện nhóm đã bị hủy|Một sự kiện nhóm bạn được mời đã bị trưởng nhóm "
								+ "hủy.");
		assertThat(rows).allSatisfy(r -> assertThat(r.get("title") + " " + r.get("content"))
				.doesNotContain("Planning")
				.doesNotContainPattern("\\d{4}-\\d{2}-\\d{2}T"));
	}

	// ---------- privacy, leadership transfer, membership removal ----------

	@Test
	void descriptionAndUrlAreVisibleOnlyToTheOrganizerAndAuthorizedInvitees() throws Exception {
		long id = createdId(call(leader, post(createUri()),
				createBody("Planning", "Secret agenda", "https://example.com/private", true, m1)));

		call(m1, get("/v1/group-events/" + id), null)
				.andExpect(jsonPath("$.data.contentVisible").value(true))
				.andExpect(jsonPath("$.data.description").value("Secret agenda"))
				.andExpect(jsonPath("$.data.url").value("https://example.com/private"));
		call(m3, get("/v1/group-events/" + id), null).andExpect(status().isForbidden());
		// TGE-06: no group access is indistinguishable from an unknown id (same status and error code).
		call(outsider, get("/v1/group-events/" + id), null).andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		call(former, get("/v1/group-events/" + id), null).andExpect(status().isNotFound());
		call(outsider, get("/v1/group-events/" + (id + 99)), null).andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		call(m1, get("/v1/group-events/" + (id + 99)), null).andExpect(status().isNotFound());
	}

	@Test
	void afterALeadershipTransferTheNewLeaderManagesWithoutSeeingTheContentAndTheOldOneKeepsOnlyTheContent()
			throws Exception {
		long id = createdId(call(leader, post(createUri()),
				createBody("Planning", "Secret agenda", "https://example.com/private", true, m2)));
		call(leader, post("/v1/groups/" + group.getId() + "/transfer-leadership"),
				"{\"newLeaderUserId\":" + m1.getId() + "}").andExpect(status().isOk());

		// New Leader m1: not the organizer, not invited.
		call(m1, get("/v1/group-events/" + id), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.canManage").value(true))
				.andExpect(jsonPath("$.data.contentVisible").value(false))
				.andExpect(jsonPath("$.data.description").doesNotExist())
				.andExpect(jsonPath("$.data.url").doesNotExist())
				.andExpect(jsonPath("$.data.invitees.length()").value(1))
				.andExpect(jsonPath("$.data.invitees[0].userId").value(m2.getId()));
		String list = call(m1, get("/v1/groups/" + group.getId() + "/events"), null)
				.andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(1))
				.andReturn().getResponse().getContentAsString();
		Map<?, ?> item = (Map<?, ?>) ((List<?>) ((Map<?, ?>) JsonMapper.builder().build().readValue(list, Map.class)
				.get("data")).get("content")).getFirst();
		assertThat(item.keySet().stream().map(String::valueOf).collect(Collectors.toSet())).containsExactlyInAnyOrder(
				"id", "groupId", "organizerUserId", "title", "startAt", "endAt", "status", "createdAt", "invitees");
		assertThat(list).doesNotContain("Secret agenda", "private");

		// Old Leader (the organizer): no management, but the content stays visible and responses stay hidden.
		call(leader, get("/v1/groups/" + group.getId() + "/events"), null).andExpect(status().isForbidden());
		call(leader, post(cancelUri(id)), null).andExpect(status().isForbidden());
		call(leader, get("/v1/group-events/" + id), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.canManage").value(false))
				.andExpect(jsonPath("$.data.contentVisible").value(true))
				.andExpect(jsonPath("$.data.description").value("Secret agenda"))
				.andExpect(jsonPath("$.data.invitees").doesNotExist());

		call(m1, post(cancelUri(id)), null).andExpect(status().isOk())
				.andExpect(jsonPath("$.data.status").value("CANCELLED"));
	}

	@Test
	void removingAMemberWithdrawsTheirFutureInvitationsAndReleasesTheirTimeButKeepsOthers() throws Exception {
		long id = createdId(call(leader, post(createUri()), createBody("Planning", "Agenda", null, true, m1, m2)));
		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());
		call(m2, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());

		call(leader, delete("/v1/groups/" + group.getId() + "/members/" + m1.getId()), null)
				.andExpect(status().isNoContent());

		assertThat(invitationResponse(id, m1)).isEqualTo("WITHDRAWN");
		assertThat(invitationResponse(id, m2)).isEqualTo("ACCEPTED");
		assertThat(busyIntervalsOf(m1)).isEmpty();
		assertThat(busyIntervalsOf(m2)).hasSize(1);
		call(m1, get("/v1/group-events/" + id), null).andExpect(status().isNotFound());
		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isForbidden());
		call(m1, get("/v1/group-events"), null).andExpect(jsonPath("$.data.content.length()").value(0));
		calendar(m1).andExpect(jsonPath("$.data.groupEvents.length()").value(0));

		// Rejoining does not bring the old invitation back.
		jdbc.update("UPDATE group_members SET status = 'ACTIVE', left_at = NULL WHERE user_id = ?", m1.getId());
		call(m1, get("/v1/group-events/" + id), null).andExpect(status().isForbidden());
		assertThat(busyIntervalsOf(m1)).isEmpty();
	}

	@Test
	void aMemberWhoLeavesKeepsNothingOfAnEventThatAlreadyEnded() throws Exception {
		long id = createdId(call(leader, post(createUri()), createBody("Planning", null, null, true, m1)));
		jdbc.update("UPDATE group_events SET start_at = ?, end_at = ? WHERE id = ?",
				java.sql.Timestamp.from(Instant.now().minus(3, ChronoUnit.DAYS)),
				java.sql.Timestamp.from(Instant.now().minus(3, ChronoUnit.DAYS).plus(1, ChronoUnit.HOURS)), id);

		call(leader, delete("/v1/groups/" + group.getId() + "/members/" + m1.getId()), null)
				.andExpect(status().isNoContent());

		assertThat(invitationResponse(id, m1)).as("past events are history").isEqualTo("PENDING");
	}

	@Test
	void theInboxListsTheCallersInvitationsOnlyWithoutDescriptionOrUrl() throws Exception {
		createdId(call(leader, post(createUri()), createBody("Planning", "Agenda", "https://example.com/x", true, m1)));

		String body = call(m1, get("/v1/group-events"), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content.length()").value(1))
				.andExpect(jsonPath("$.data.content[0].myResponse").value("PENDING"))
				.andReturn().getResponse().getContentAsString();
		assertThat(body).doesNotContain("Agenda", "example.com");
		call(m2, get("/v1/group-events"), null).andExpect(jsonPath("$.data.content.length()").value(0));
		call(leader, get("/v1/group-events"), null).andExpect(jsonPath("$.data.content.length()").value(0));
	}

	@Test
	void theGroupFilterKeepsOnlyTheCallersInvitationsOfThatGroupAndTheUnfilteredInboxStaysTheSame() throws Exception {
		TeamGroup other = groupRepository.save(new TeamGroup(leader.getId(), "Other", "seeded"));
		memberRepository.save(new GroupMember(other.getId(), leader.getId(), GroupRole.LEADER,
				Instant.now().minus(1, ChronoUnit.HOURS).truncatedTo(ChronoUnit.MILLIS)));
		memberRepository.save(new GroupMember(other.getId(), m1.getId(), GroupRole.MEMBER,
				Instant.now().minus(1, ChronoUnit.HOURS).truncatedTo(ChronoUnit.MILLIS)));
		long first = createdId(call(leader, post(createUri()), createBody("First", "Secret agenda", null, true, m1, m2)));
		long second = createdId(call(leader, post("/v1/groups/" + other.getId() + "/events"),
				createBody("Second", null, null, true, m1)));
		call(m1, post(respondUri(first)), "{\"decision\":\"DECLINE\"}").andExpect(status().isOk());

		String filtered = call(m1, get("/v1/group-events?groupId=" + group.getId()), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content.length()").value(1))
				.andExpect(jsonPath("$.data.content[0].id").value(first))
				.andExpect(jsonPath("$.data.content[0].myResponse").value("DECLINED"))
				.andExpect(jsonPath("$.data.totalElements").value(1))
				.andReturn().getResponse().getContentAsString();
		assertThat(filtered).doesNotContain("Secret agenda", "invitees");
		call(m1, get("/v1/group-events?groupId=" + other.getId()), null)
				.andExpect(jsonPath("$.data.content.length()").value(1))
				.andExpect(jsonPath("$.data.content[0].id").value(second))
				.andExpect(jsonPath("$.data.content[0].myResponse").value("PENDING"));
		call(m1, get("/v1/group-events"), null).andExpect(jsonPath("$.data.content.length()").value(2))
				.andExpect(jsonPath("$.data.totalElements").value(2));
		// m2 was invited to the first group only and never belonged to the second.
		call(m2, get("/v1/group-events?groupId=" + group.getId()), null)
				.andExpect(jsonPath("$.data.content.length()").value(1))
				.andExpect(jsonPath("$.data.content[0].id").value(first));
		call(m2, get("/v1/group-events?groupId=" + other.getId()), null)
				.andExpect(jsonPath("$.data.content.length()").value(0));
		// A member who was not invited sees nothing, the same as the unfiltered inbox.
		call(m3, get("/v1/group-events?groupId=" + group.getId()), null)
				.andExpect(jsonPath("$.data.content.length()").value(0));
		call(m1, get("/v1/group-events?groupId=not-a-number"), null).andExpect(status().isBadRequest());
	}

	@Test
	void theGroupFilterPagesStablyWithTheGroupFilterAppliedBeforePaging() throws Exception {
		Instant baseStart = start;
		Instant baseEnd = end;
		long[] ids = new long[3];
		for (int i = 0; i < 3; i++) {
			start = baseStart.plus(i, ChronoUnit.DAYS);
			end = baseEnd.plus(i, ChronoUnit.DAYS);
			ids[i] = createdId(call(leader, post(createUri()), createBody("Event " + i, null, null, true, m1)));
		}
		TeamGroup other = groupRepository.save(new TeamGroup(leader.getId(), "Other", "seeded"));
		memberRepository.save(new GroupMember(other.getId(), leader.getId(), GroupRole.LEADER,
				Instant.now().minus(1, ChronoUnit.HOURS).truncatedTo(ChronoUnit.MILLIS)));
		memberRepository.save(new GroupMember(other.getId(), m1.getId(), GroupRole.MEMBER,
				Instant.now().minus(1, ChronoUnit.HOURS).truncatedTo(ChronoUnit.MILLIS)));
		start = baseStart.plus(10, ChronoUnit.DAYS);
		end = baseEnd.plus(10, ChronoUnit.DAYS);
		call(leader, post("/v1/groups/" + other.getId() + "/events"), createBody("Elsewhere", null, null, true, m1))
				.andExpect(status().isCreated());

		String uri = "/v1/group-events?groupId=" + group.getId() + "&size=2";
		call(m1, get(uri + "&page=0"), null).andExpect(jsonPath("$.data.content.length()").value(2))
				.andExpect(jsonPath("$.data.content[0].id").value(ids[2]))
				.andExpect(jsonPath("$.data.content[1].id").value(ids[1]))
				.andExpect(jsonPath("$.data.totalElements").value(3))
				.andExpect(jsonPath("$.data.totalPages").value(2));
		call(m1, get(uri + "&page=1"), null).andExpect(jsonPath("$.data.content.length()").value(1))
				.andExpect(jsonPath("$.data.content[0].id").value(ids[0]));
		call(m1, get(uri + "&page=0"), null).andExpect(jsonPath("$.data.content[0].id").value(ids[2]));
	}

	@Test
	void aLeaderWhoIsAlsoInvitedSeesOnlyTheirOwnInvitationAndNoOneElsesResponse() throws Exception {
		openAllWeek(leader);
		long id = createdId(call(leader, post(createUri()), createBody("Planning", "Agenda", "https://example.com/x",
				true, leader, m1)));
		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());

		String body = call(leader, get("/v1/group-events?groupId=" + group.getId()), null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content.length()").value(1))
				.andExpect(jsonPath("$.data.content[0].id").value(id))
				.andExpect(jsonPath("$.data.content[0].myResponse").value("PENDING"))
				.andReturn().getResponse().getContentAsString();
		assertThat(body).doesNotContain("Agenda", "example.com", "ACCEPTED", "invitees");
		// The Leader still manages the event through the existing Leader-only list.
		call(leader, get("/v1/groups/" + group.getId() + "/events"), null)
				.andExpect(jsonPath("$.data.content.length()").value(1));
		call(m2, get("/v1/groups/" + group.getId() + "/events"), null).andExpect(status().isForbidden());
	}

	@Test
	void aFormerMemberCannotRecoverWithdrawnInvitationsThroughTheFilterEvenAfterRejoining() throws Exception {
		long id = createdId(call(leader, post(createUri()), createBody("Planning", null, null, true, m1, m2)));
		call(m1, post(respondUri(id)), "{\"decision\":\"ACCEPT\"}").andExpect(status().isOk());
		String uri = "/v1/group-events?groupId=" + group.getId();
		call(m1, get(uri), null).andExpect(jsonPath("$.data.content.length()").value(1));

		call(leader, delete("/v1/groups/" + group.getId() + "/members/" + m1.getId()), null)
				.andExpect(status().isNoContent());
		call(m1, get(uri), null).andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(0))
				.andExpect(jsonPath("$.data.totalElements").value(0));
		call(m2, get(uri), null).andExpect(jsonPath("$.data.content.length()").value(1));

		jdbc.update("UPDATE group_members SET status = 'ACTIVE', left_at = NULL WHERE user_id = ?", m1.getId());
		call(m1, get(uri), null).andExpect(jsonPath("$.data.content.length()").value(0));
		call(m1, get("/v1/group-events"), null).andExpect(jsonPath("$.data.content.length()").value(0));
		// A long-gone member and an outsider are not told anything about the group either.
		call(former, get(uri), null).andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(0));
		call(outsider, get(uri), null).andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(0));
	}

	@Test
	void anonymousCallsAreRejected() throws Exception {
		mockMvc.perform(get("/v1/group-events")).andExpect(status().isUnauthorized());
		mockMvc.perform(post(createUri()).contentType(MediaType.APPLICATION_JSON)
				.content(createBody("Planning", null, null, true, m1))).andExpect(status().isUnauthorized());
	}

	// ---------- helpers ----------

	private String createUri() {
		return "/v1/groups/" + group.getId() + "/events";
	}

	private static String respondUri(long id) {
		return "/v1/group-events/" + id + "/respond";
	}

	private static String cancelUri(long id) {
		return "/v1/group-events/" + id + "/cancel";
	}

	private ResultActions call(User caller, MockHttpServletRequestBuilder request, String json) throws Exception {
		request.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(caller).value());
		if (json != null) {
			request.contentType(MediaType.APPLICATION_JSON).content(json);
		}
		return mockMvc.perform(request);
	}

	private ResultActions calendar(User user) throws Exception {
		return call(user, get("/v1/calendar?start=" + start.minus(1, ChronoUnit.DAYS) + "&end="
				+ end.plus(1, ChronoUnit.DAYS)), (String) null).andExpect(status().isOk());
	}

	/** Busy ranges of the user as the group availability endpoint shows them (ranges only). */
	private List<String> busyIntervalsOf(User user) throws Exception {
		String json = call(leader, get("/v1/groups/" + group.getId() + "/availability?start="
				+ start.minus(1, ChronoUnit.DAYS) + "&end=" + end.plus(1, ChronoUnit.DAYS)), (String) null)
				.andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
		List<?> members = (List<?>) ((Map<?, ?>) JsonMapper.builder().build().readValue(json, Map.class)
				.get("data")).get("members");
		List<String> result = new ArrayList<>();
		for (Object m : members) {
			Map<?, ?> member = (Map<?, ?>) m;
			if (((Number) member.get("userId")).longValue() == user.getId()) {
				for (Object b : (List<?>) member.get("busy")) {
					Map<?, ?> busy = (Map<?, ?>) b;
					result.add(busy.get("startAt") + "/" + busy.get("endAt"));
				}
			}
		}
		return result;
	}

	private String createBody(String title, String description, String url, boolean confirmPartial, User... invitees) {
		Map<User, String> expected = new java.util.LinkedHashMap<>();
		for (User invitee : invitees) {
			expected.put(invitee, "AVAILABLE");
		}
		return createBody(title, description, url, confirmPartial, expected,
				"k-" + UUID.nameUUIDFromBytes((title + invitees.length).getBytes()) + "-fixed");
	}

	private String createBody(String title, String description, String url, boolean confirmPartial,
							  Map<User, String> expected, String key) {
		String ids = expected.keySet().stream().map(u -> String.valueOf(u.getId())).collect(Collectors.joining(","));
		String exp = expected.entrySet().stream().map(e -> "{\"userId\":" + e.getKey().getId() + ",\"status\":\""
				+ e.getValue() + "\"}").collect(Collectors.joining(","));
		return "{\"title\":" + quote(title) + (description == null ? "" : ",\"description\":" + quote(description))
				+ (url == null ? "" : ",\"url\":" + quote(url)) + ",\"startAt\":\"" + start + "\",\"endAt\":\"" + end
				+ "\",\"inviteeIds\":[" + ids + "],\"idempotencyKey\":\"" + key + "\",\"expectedAvailability\":["
				+ exp + "],\"confirmPartial\":" + confirmPartial + "}";
	}

	private static String quote(String text) {
		return "\"" + text.replace("\\", "\\\\").replace("\"", "\\\"").replace("\u0007", "\\u0007") + "\"";
	}

	private long createdId(ResultActions result) throws Exception {
		String json = result.andReturn().getResponse().getContentAsString();
		return ((Number) ((Map<?, ?>) JsonMapper.builder().build().readValue(json, Map.class).get("data")).get("id"))
				.longValue();
	}

	private int eventCount() {
		return jdbc.queryForObject("SELECT COUNT(*) FROM group_events", Integer.class);
	}

	private int requestRows() {
		return jdbc.queryForObject("SELECT COUNT(*) FROM group_event_requests", Integer.class);
	}

	private int notificationCount(String type, User user) {
		return jdbc.queryForObject("SELECT COUNT(*) FROM notifications WHERE type = ? AND user_id = ?",
				Integer.class, type, user.getId());
	}

	private String invitationResponse(long eventId, User user) {
		return jdbc.queryForObject("SELECT response FROM group_event_invitees WHERE event_id = ? AND user_id = ?",
				String.class, eventId, user.getId());
	}

	private void openAllWeek(User user) {
		for (int day = 1; day <= 7; day++) {
			AvailabilityRuleEntity rule = new AvailabilityRuleEntity();
			rule.setUserId(user.getId());
			rule.setDayOfWeek((short) day);
			rule.setStartTime(LocalTime.parse("00:00"));
			rule.setEndTime(LocalTime.parse("23:59"));
			rule.setActive(true);
			ruleIds.add(ruleRepository.saveAndFlush(rule).getId());
		}
	}

	private void fixedEvent(User user, Instant from, Instant to) {
		FixedEventEntity event = new FixedEventEntity();
		event.setUserId(user.getId());
		event.setTitle("Private commitment");
		event.setRecurrenceType(RecurrenceType.ONCE);
		event.setStartAt(from);
		event.setEndAt(to);
		fixedIds.add(fixedEventRepository.saveAndFlush(event).getId());
	}

	private User newUser(String email) {
		User user = userRepository.save(new User(email, "$2a$10$hash", "User " + email, null));
		extraUserIds.add(user.getId());
		return user;
	}

	private GroupMember addMember(User user, GroupRole role) {
		return memberRepository.save(new GroupMember(group.getId(), user.getId(), role,
				Instant.now().minus(1, ChronoUnit.HOURS).truncatedTo(ChronoUnit.MILLIS)));
	}
}
