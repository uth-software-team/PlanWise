package group16.webapp.modules.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.common.ratelimit.RateLimiter;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * WP-2a group invitations through the real API (H2, real JWTs). The caller of {@code callAuthenticated} is the
 * Leader of the seeded group; other accounts act through {@link #callAs}. The V17 partial unique index is covered on
 * PostgreSQL by {@code GroupInvitationConcurrencyPgTests}; here the service check enforces the same rule.
 */
class GroupInvitationControllerTests extends AuthenticatedMvcTest {

	private static final String LEADER_EMAIL = "caller@example.com";

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private JwtService jwtService;

	@Autowired
	private TeamGroupRepository groupRepository;

	@Autowired
	private GroupMemberRepository memberRepository;

	@Autowired
	private JdbcTemplate jdbc;

	@Autowired
	private RateLimiter rateLimiter;

	@Value("${app.group.invitation-rate-limit.per-inviter-per-hour}")
	private int invitesPerHour;

	private final List<Long> extraUserIds = new ArrayList<>();

	@AfterEach
	void cleanUp() {
		rateLimiter.reset();
		jdbc.update("DELETE FROM notifications");
		jdbc.update("DELETE FROM group_invitations");
		memberRepository.deleteAllInBatch();
		groupRepository.deleteAllInBatch();
		userRepository.deleteAllById(extraUserIds);
		extraUserIds.clear();
	}

	// ---------- POST /v1/groups/{groupId}/invitations ----------

	@Test
	void leaderInvitesCreatesPendingRecordWithoutMembershipAndNotifiesRecipient() throws Exception {
		TeamGroup group = seedGroup(leader());
		User target = newUser("target@example.com");

		String body = invite(group, "TARGET@Example.com")
				.andExpect(status().isCreated())
				.andExpect(jsonPath("$.success").value(true))
				.andExpect(jsonPath("$.data.status").value("PENDING"))
				.andExpect(jsonPath("$.data.viewerRole").value("LEADER"))
				.andExpect(jsonPath("$.data.groupId").value(group.getId()))
				.andExpect(jsonPath("$.data.recipientUserId").value(target.getId()))
				.andExpect(jsonPath("$.data.recipientEmail").value("target@example.com"))
				.andExpect(jsonPath("$.data.createdAt").isNotEmpty())
				.andExpect(jsonPath("$.data.resolvedAt").doesNotExist())
				.andReturn().getResponse().getContentAsString();
		long id = idOf(body);

		assertThat(memberRepository.findByGroupIdAndUserId(group.getId(), target.getId())).isEmpty();
		assertThat(notifications(target, "GROUP_INVITED", id)).isEqualTo(1);
	}

	/**
	 * Audit TGE-02 (TV1 2026-12-08): every invite attempt of a LEADER counts, an unknown email (404) included; over
	 * the hourly limit the request is 429 and nothing is saved or sent, whatever the email.
	 */
	@Test
	void invitesOverTheHourlyLimitAre429AndUnknownEmailsCount() throws Exception {
		User leader = leader();
		TeamGroup group = seedGroup(leader);
		User target = newUser("target@example.com");
		for (int i = 0; i < invitesPerHour - 1; i++) {
			assertThat(rateLimiter.tryAcquire("group-invite:" + leader.getId(), invitesPerHour, Duration.ofHours(1)))
					.isTrue();
		}

		invite(group, "nobody@example.com").andExpect(status().isNotFound());
		invite(group, "target@example.com").andExpect(status().isTooManyRequests())
				.andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));
		invite(group, "nobody@example.com").andExpect(status().isTooManyRequests());

		assertThat(count("SELECT COUNT(*) FROM group_invitations")).isZero();
		assertThat(count("SELECT COUNT(*) FROM notifications WHERE user_id = " + target.getId())).isZero();
	}

	@Test
	void inviteValidationAndConflicts() throws Exception {
		User leader = leader();
		TeamGroup group = seedGroup(leader);
		User member = newUser("member@example.com");
		addMember(group, member, GroupRole.MEMBER);
		User inactive = newUser("inactive@example.com");
		inactive.deactivate();
		userRepository.save(inactive);
		newUser("pending@example.com");

		invite(group, "nobody@example.com").andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		invite(group, "inactive@example.com").andExpect(status().isNotFound());
		invite(group, LEADER_EMAIL).andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
		invite(group, "member@example.com").andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
		invite(group, "pending@example.com").andExpect(status().isCreated());
		invite(group, "pending@example.com").andExpect(status().isConflict())
				.andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
		callAuthenticated(HttpMethod.POST, invitationsUri(group), "{\"email\":\"not-an-email\"}")
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		callAuthenticated(HttpMethod.POST, "/v1/groups/999999/invitations", "{\"email\":\"x@example.com\"}")
				.andExpect(status().isNotFound());
		callAnonymous(HttpMethod.POST, invitationsUri(group), "{\"email\":\"x@example.com\"}")
				.andExpect(status().isUnauthorized());

		assertThat(count("SELECT count(*) FROM group_invitations")).isEqualTo(1);
	}

	@Test
	void nonLeadersCannotInviteOrReadOrRevoke() throws Exception {
		User leader = leader();
		TeamGroup group = seedGroup(leader);
		User member = newUser("member@example.com");
		addMember(group, member, GroupRole.MEMBER);
		User stranger = newUser("stranger@example.com");
		User target = newUser("target@example.com");
		long id = idOf(invite(group, "target@example.com").andExpect(status().isCreated()).andReturn()
				.getResponse().getContentAsString());

		for (User caller : List.of(member, stranger)) {
			// 403 comes before the target lookup, so an unknown email does not leak as 404.
			callAs(caller, HttpMethod.POST, invitationsUri(group), "{\"email\":\"nobody@example.com\"}")
					.andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("FORBIDDEN"));
			callAs(caller, HttpMethod.GET, invitationsUri(group), null).andExpect(status().isForbidden());
			callAs(caller, HttpMethod.POST, invitationsUri(group) + "/" + id + "/revoke", null)
					.andExpect(status().isForbidden());
		}

		assertThat(statusOf(id)).isEqualTo("PENDING");
		assertThat(memberRepository.findByGroupIdAndUserId(group.getId(), target.getId())).isEmpty();
	}

	// ---------- pending invitations grant nothing ----------

	@Test
	void pendingInvitationGrantsNoGroupTaskOrMemberListAccess() throws Exception {
		TeamGroup group = seedGroup(leader());
		User target = newUser("target@example.com");
		invite(group, "target@example.com").andExpect(status().isCreated());

		callAs(target, HttpMethod.GET, "/v1/groups/" + group.getId(), null).andExpect(status().isForbidden());
		callAs(target, HttpMethod.GET, "/v1/groups/" + group.getId() + "/tasks", null)
				.andExpect(status().isForbidden());
		callAs(target, HttpMethod.GET, "/v1/groups", null).andExpect(jsonPath("$.data", hasSize(0)));
	}

	// ---------- GET detail and lists ----------

	@Test
	void detailReturnsMinimalProjectionToRecipientAndManagementProjectionToCurrentLeader() throws Exception {
		TeamGroup group = seedGroup(leader());
		User target = newUser("target@example.com");
		User stranger = newUser("stranger@example.com");
		long id = idOf(invite(group, "target@example.com").andReturn().getResponse().getContentAsString());
		String uri = "/v1/group-invitations/" + id;

		String recipientJson = callAs(target, HttpMethod.GET, uri, null).andExpect(status().isOk())
				.andExpect(jsonPath("$.data.viewerRole").value("RECIPIENT"))
				.andExpect(jsonPath("$.data.groupName").value("Seeded"))
				.andExpect(jsonPath("$.data.inviterDisplayName").value("Caller"))
				.andExpect(jsonPath("$.data.status").value("PENDING"))
				.andReturn().getResponse().getContentAsString();
		Map<String, Object> keys = JsonPath.read(recipientJson, "$.data");
		assertThat(keys.keySet()).containsExactlyInAnyOrder("id", "viewerRole", "groupName", "groupDescription",
				"inviterDisplayName", "status", "createdAt");

		callAuthenticated(HttpMethod.GET, uri, null).andExpect(status().isOk())
				.andExpect(jsonPath("$.data.viewerRole").value("LEADER"))
				.andExpect(jsonPath("$.data.groupId").value(group.getId()))
				.andExpect(jsonPath("$.data.recipientEmail").value("target@example.com"));

		callAs(stranger, HttpMethod.GET, uri, null).andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		callAuthenticated(HttpMethod.GET, "/v1/group-invitations/999999", null).andExpect(status().isNotFound());
		callAnonymous(HttpMethod.GET, uri, null).andExpect(status().isUnauthorized());
	}

	@Test
	void formerLeaderGets404OnDetailAfterTransfer() throws Exception {
		TeamGroup group = seedGroup(leader());
		User successor = newUser("successor@example.com");
		addMember(group, successor, GroupRole.MEMBER);
		newUser("target@example.com");
		long id = idOf(invite(group, "target@example.com").andReturn().getResponse().getContentAsString());

		transferTo(group, successor);

		callAuthenticated(HttpMethod.GET, "/v1/group-invitations/" + id, null).andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		// The new LEADER reads the (now revoked) invitation with the management projection.
		callAs(successor, HttpMethod.GET, "/v1/group-invitations/" + id, null).andExpect(status().isOk())
				.andExpect(jsonPath("$.data.viewerRole").value("LEADER"))
				.andExpect(jsonPath("$.data.status").value("REVOKED"));
	}

	@Test
	void listsDefaultToPendingNewestFirstAndAreScopedToTheCaller() throws Exception {
		TeamGroup group = seedGroup(leader());
		User t1 = newUser("t1@example.com");
		User t2 = newUser("t2@example.com");
		User t3 = newUser("t3@example.com");
		long i1 = idOf(invite(group, "t1@example.com").andReturn().getResponse().getContentAsString());
		long i2 = idOf(invite(group, "t2@example.com").andReturn().getResponse().getContentAsString());
		long i3 = idOf(invite(group, "t3@example.com").andReturn().getResponse().getContentAsString());
		callAs(t2, HttpMethod.POST, "/v1/group-invitations/" + i2 + "/decline", null).andExpect(status().isOk());

		callAuthenticated(HttpMethod.GET, invitationsUri(group), null).andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content[*].id").value(contains((int) i3, (int) i1)))
				.andExpect(jsonPath("$.data.totalElements").value(2));
		callAuthenticated(HttpMethod.GET, invitationsUri(group) + "?status=DECLINED", null)
				.andExpect(jsonPath("$.data.content[*].id").value(contains((int) i2)));
		callAuthenticated(HttpMethod.GET, invitationsUri(group) + "?size=1&page=1", null)
				.andExpect(jsonPath("$.data.content[*].id").value(contains((int) i1)))
				.andExpect(jsonPath("$.data.last").value(true));
		callAuthenticated(HttpMethod.GET, invitationsUri(group) + "?size=0", null).andExpect(status().isBadRequest());

		callAs(t1, HttpMethod.GET, "/v1/group-invitations", null).andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content[*].id").value(contains((int) i1)))
				.andExpect(jsonPath("$.data.content[0].viewerRole").value("RECIPIENT"))
				.andExpect(jsonPath("$.data.content[0].recipientEmail").doesNotExist());
		callAs(t3, HttpMethod.GET, "/v1/group-invitations?status=ACCEPTED", null)
				.andExpect(jsonPath("$.data.content", hasSize(0)));
		callAuthenticated(HttpMethod.GET, "/v1/group-invitations", null)
				.andExpect(jsonPath("$.data.content", hasSize(0)));
	}

	// ---------- accept / decline ----------

	@Test
	void acceptCreatesExactlyOneMemberAndGrantsAccessAndNotifiesLeader() throws Exception {
		TeamGroup group = seedGroup(leader());
		User target = newUser("target@example.com");
		long id = idOf(invite(group, "target@example.com").andReturn().getResponse().getContentAsString());

		callAs(target, HttpMethod.POST, "/v1/group-invitations/" + id + "/accept", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.status").value("ACCEPTED"))
				.andExpect(jsonPath("$.data.viewerRole").value("RECIPIENT"))
				.andExpect(jsonPath("$.data.groupId").value(group.getId()))
				.andExpect(jsonPath("$.data.resolvedAt").isNotEmpty());

		assertThat(count("SELECT count(*) FROM group_members WHERE group_id = " + group.getId()
				+ " AND user_id = " + target.getId() + " AND role = 'MEMBER' AND status = 'ACTIVE'")).isEqualTo(1);
		assertThat(notifications(leader(), "GROUP_INVITE_ACCEPTED", id)).isEqualTo(1);
		callAs(target, HttpMethod.GET, "/v1/groups/" + group.getId(), null).andExpect(status().isOk());
		callAs(target, HttpMethod.GET, "/v1/groups/" + group.getId() + "/tasks", null).andExpect(status().isOk());

		// Terminal: acting again is a conflict and changes nothing.
		callAs(target, HttpMethod.POST, "/v1/group-invitations/" + id + "/accept", null)
				.andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("DATA_CONFLICT"));
		callAs(target, HttpMethod.POST, "/v1/group-invitations/" + id + "/decline", null)
				.andExpect(status().isConflict());
		callAuthenticated(HttpMethod.POST, invitationsUri(group) + "/" + id + "/revoke", null)
				.andExpect(status().isConflict());
		assertThat(count("SELECT count(*) FROM group_members WHERE group_id = " + group.getId()
				+ " AND user_id = " + target.getId())).isEqualTo(1);
		assertThat(notifications(leader(), "GROUP_INVITE_ACCEPTED", id)).isEqualTo(1);
	}

	@Test
	void acceptReactivatesTheFormerMembershipRowAsMember() throws Exception {
		TeamGroup group = seedGroup(leader());
		User target = newUser("former@example.com");
		Instant oldJoin = Instant.now().minus(2, ChronoUnit.HOURS).truncatedTo(ChronoUnit.MILLIS);
		GroupMember seeded = memberRepository.save(new GroupMember(group.getId(), target.getId(), GroupRole.LEADER, oldJoin));
		jdbc.update("UPDATE group_members SET status = 'INACTIVE', left_at = ? WHERE id = ?",
				java.sql.Timestamp.from(oldJoin.plusSeconds(1)), seeded.getId());
		long id = idOf(invite(group, "former@example.com").andExpect(status().isCreated()).andReturn()
				.getResponse().getContentAsString());

		callAs(target, HttpMethod.POST, "/v1/group-invitations/" + id + "/accept", null).andExpect(status().isOk());

		GroupMember row = memberRepository.findByGroupIdAndUserId(group.getId(), target.getId()).orElseThrow();
		assertThat(row.getId()).isEqualTo(seeded.getId());
		assertThat(row.getRole()).isEqualTo(GroupRole.MEMBER);
		assertThat(row.getLeftAt()).isNull();
		assertThat(row.getJoinedAt()).isAfter(oldJoin);
	}

	@Test
	void onlyTheRecipientCanRespondAndOthersGet404WithNoChange() throws Exception {
		TeamGroup group = seedGroup(leader());
		newUser("target@example.com");
		User third = newUser("third@example.com");
		long id = idOf(invite(group, "target@example.com").andReturn().getResponse().getContentAsString());

		for (String action : List.of("accept", "decline")) {
			callAs(third, HttpMethod.POST, "/v1/group-invitations/" + id + "/" + action, null)
					.andExpect(status().isNotFound());
			// Not even the inviter may answer on the recipient's behalf.
			callAuthenticated(HttpMethod.POST, "/v1/group-invitations/" + id + "/" + action, null)
					.andExpect(status().isNotFound());
			callAuthenticated(HttpMethod.POST, "/v1/group-invitations/999999/" + action, null)
					.andExpect(status().isNotFound());
		}
		assertThat(statusOf(id)).isEqualTo("PENDING");
		assertThat(count("SELECT count(*) FROM group_members WHERE group_id = " + group.getId())).isEqualTo(1);
	}

	@Test
	void declineChangesOnlyTheInvitationNotifiesLeaderAndAllowsReinvite() throws Exception {
		TeamGroup group = seedGroup(leader());
		User target = newUser("target@example.com");
		long id = idOf(invite(group, "target@example.com").andReturn().getResponse().getContentAsString());

		callAs(target, HttpMethod.POST, "/v1/group-invitations/" + id + "/decline", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.status").value("DECLINED"))
				.andExpect(jsonPath("$.data.groupId").doesNotExist());

		assertThat(memberRepository.findByGroupIdAndUserId(group.getId(), target.getId())).isEmpty();
		assertThat(notifications(leader(), "GROUP_INVITE_DECLINED", id)).isEqualTo(1);
		callAs(target, HttpMethod.POST, "/v1/group-invitations/" + id + "/accept", null)
				.andExpect(status().isConflict());

		long second = idOf(invite(group, "target@example.com").andExpect(status().isCreated()).andReturn()
				.getResponse().getContentAsString());
		assertThat(second).isNotEqualTo(id);
		assertThat(statusOf(id)).isEqualTo("DECLINED");
		assertThat(statusOf(second)).isEqualTo("PENDING");
	}

	@Test
	void acceptOfAnInvitationWhoseInviterIsNoLongerLeaderIsConflictAndAddsNoMember() throws Exception {
		TeamGroup group = seedGroup(leader());
		User ex = newUser("ex@example.com");
		addMember(group, ex, GroupRole.MEMBER);
		User target = newUser("target@example.com");
		// A legacy/inconsistent row: PENDING but issued by someone who is only a MEMBER.
		jdbc.update("INSERT INTO group_invitations (group_id, inviter_user_id, recipient_user_id, status, created_at)"
				+ " VALUES (?, ?, ?, 'PENDING', CURRENT_TIMESTAMP)", group.getId(), ex.getId(), target.getId());
		long id = jdbc.queryForObject("SELECT max(id) FROM group_invitations", Long.class);

		callAs(target, HttpMethod.POST, "/v1/group-invitations/" + id + "/accept", null)
				.andExpect(status().isConflict());

		assertThat(memberRepository.findByGroupIdAndUserId(group.getId(), target.getId())).isEmpty();
		assertThat(statusOf(id)).isEqualTo("PENDING");
	}

	// ---------- revoke ----------

	@Test
	void leaderRevokesNotifiesRecipientBlocksResponseAndAllowsReinvite() throws Exception {
		TeamGroup group = seedGroup(leader());
		User target = newUser("target@example.com");
		long id = idOf(invite(group, "target@example.com").andReturn().getResponse().getContentAsString());

		callAuthenticated(HttpMethod.POST, invitationsUri(group) + "/" + id + "/revoke", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.status").value("REVOKED"))
				.andExpect(jsonPath("$.data.resolvedAt").isNotEmpty());

		assertThat(notifications(target, "GROUP_INVITE_REVOKED", id)).isEqualTo(1);
		callAs(target, HttpMethod.POST, "/v1/group-invitations/" + id + "/accept", null)
				.andExpect(status().isConflict());
		callAuthenticated(HttpMethod.POST, invitationsUri(group) + "/" + id + "/revoke", null)
				.andExpect(status().isConflict());
		invite(group, "target@example.com").andExpect(status().isCreated());
		assertThat(memberRepository.findByGroupIdAndUserId(group.getId(), target.getId())).isEmpty();
	}

	@Test
	void revokeThroughAnotherGroupsPathIsNotFound() throws Exception {
		User leader = leader();
		TeamGroup group = seedGroup(leader);
		TeamGroup other = seedGroup(leader);
		newUser("target@example.com");
		long id = idOf(invite(group, "target@example.com").andReturn().getResponse().getContentAsString());

		callAuthenticated(HttpMethod.POST, invitationsUri(other) + "/" + id + "/revoke", null)
				.andExpect(status().isNotFound());
		callAuthenticated(HttpMethod.POST, invitationsUri(group) + "/999999/revoke", null)
				.andExpect(status().isNotFound());
		assertThat(statusOf(id)).isEqualTo("PENDING");
	}

	// ---------- leadership hand-over ----------

	@Test
	void transferRevokesPendingInvitationsOfTheOutgoingLeaderOnly() throws Exception {
		TeamGroup group = seedGroup(leader());
		User successor = newUser("successor@example.com");
		addMember(group, successor, GroupRole.MEMBER);
		User t1 = newUser("t1@example.com");
		User t2 = newUser("t2@example.com");
		long old = idOf(invite(group, "t1@example.com").andReturn().getResponse().getContentAsString());
		long declined = idOf(invite(group, "t2@example.com").andReturn().getResponse().getContentAsString());
		callAs(t2, HttpMethod.POST, "/v1/group-invitations/" + declined + "/decline", null).andExpect(status().isOk());

		transferTo(group, successor);

		assertThat(statusOf(old)).isEqualTo("REVOKED");
		assertThat(statusOf(declined)).as("terminal rows are preserved").isEqualTo("DECLINED");
		assertThat(notifications(t1, "GROUP_INVITE_REVOKED", old)).isEqualTo(1);
		assertThat(notifications(t2, "GROUP_INVITE_REVOKED", declined)).isZero();
		callAs(t1, HttpMethod.POST, "/v1/group-invitations/" + old + "/accept", null).andExpect(status().isConflict());
		// The new LEADER invites afresh.
		callAs(successor, HttpMethod.POST, invitationsUri(group), "{\"email\":\"t1@example.com\"}")
				.andExpect(status().isCreated());
	}

	@Test
	void leaderLeavingWithASuccessorRevokesTheirPendingInvitations() throws Exception {
		TeamGroup group = seedGroup(leader());
		User successor = newUser("successor@example.com");
		addMember(group, successor, GroupRole.MEMBER);
		User target = newUser("target@example.com");
		long id = idOf(invite(group, "target@example.com").andReturn().getResponse().getContentAsString());

		callAuthenticated(HttpMethod.DELETE, "/v1/groups/" + group.getId() + "/members/" + leader().getId()
				+ "?expectedSuccessorUserId=" + successor.getId(), null).andExpect(status().isNoContent());

		assertThat(statusOf(id)).isEqualTo("REVOKED");
		assertThat(notifications(target, "GROUP_INVITE_REVOKED", id)).isEqualTo(1);
	}

	// ---------- helpers ----------

	private ResultActions invite(TeamGroup group, String email) throws Exception {
		return callAuthenticated(HttpMethod.POST, invitationsUri(group), "{\"email\":\"" + email + "\"}");
	}

	private void transferTo(TeamGroup group, User newLeader) throws Exception {
		callAuthenticated(HttpMethod.POST, "/v1/groups/" + group.getId() + "/transfer-leadership",
				"{\"newLeaderUserId\":" + newLeader.getId() + "}").andExpect(status().isOk());
	}

	private static String invitationsUri(TeamGroup group) {
		return "/v1/groups/" + group.getId() + "/invitations";
	}

	private static long idOf(String json) {
		return ((Number) JsonPath.read(json, "$.data.id")).longValue();
	}

	private String statusOf(long invitationId) {
		return jdbc.queryForObject("SELECT status FROM group_invitations WHERE id = ?", String.class, invitationId);
	}

	private int count(String sql) {
		return jdbc.queryForObject(sql, Integer.class);
	}

	private int notifications(User recipient, String type, long invitationId) {
		return jdbc.queryForObject("SELECT count(*) FROM notifications WHERE user_id = ? AND type = ? "
				+ "AND reference_type = 'GROUP_INVITATION' AND reference_id = ?", Integer.class,
				recipient.getId(), type, invitationId);
	}

	private User leader() {
		return userRepository.findByEmail(LEADER_EMAIL).orElseThrow();
	}

	private User newUser(String email) {
		User user = userRepository.save(new User(email, "$2a$10$hash", "User " + email, null));
		extraUserIds.add(user.getId());
		return user;
	}

	private TeamGroup seedGroup(User leader) {
		TeamGroup group = groupRepository.save(new TeamGroup(leader.getId(), "Seeded", "seeded description"));
		addMember(group, leader, GroupRole.LEADER);
		return group;
	}

	private void addMember(TeamGroup group, User user, GroupRole role) {
		memberRepository.save(new GroupMember(group.getId(), user.getId(), role,
				Instant.now().truncatedTo(ChronoUnit.MILLIS)));
	}

	private ResultActions callAs(User user, HttpMethod method, String uri, String jsonBody) throws Exception {
		MockHttpServletRequestBuilder builder = request(method, uri)
				.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(user).value());
		if (jsonBody != null) {
			builder.contentType(MediaType.APPLICATION_JSON).content(jsonBody);
		}
		return mockMvc.perform(builder);
	}
}
