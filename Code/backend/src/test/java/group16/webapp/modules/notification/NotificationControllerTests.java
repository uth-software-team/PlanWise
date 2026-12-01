package group16.webapp.modules.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;

import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;

/** Recipient-scoped list, unread count, mark one / all as read through the real API (H2, real JWTs). */
class NotificationControllerTests extends AuthenticatedMvcTest {

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private JwtService jwtService;

	@Autowired
	private NotificationApi notificationApi;

	@Autowired
	private JdbcTemplate jdbc;

	private final List<Long> extraUserIds = new ArrayList<>();
	private User caller;
	private User other;

	@BeforeEach
	void seed() {
		jdbc.update("DELETE FROM notifications");
		caller = userRepository.findByEmail("caller@example.com").orElseThrow();
		other = userRepository.save(new User("other@example.com", "$2a$10$hash", "Other", null));
		extraUserIds.add(other.getId());
	}

	@AfterEach
	void cleanUp() {
		jdbc.update("DELETE FROM notifications");
		userRepository.deleteAllById(extraUserIds);
		extraUserIds.clear();
	}

	@Test
	void everyRouteNeedsAuthentication() throws Exception {
		callAnonymous(HttpMethod.GET, "/v1/notifications", null).andExpect(status().isUnauthorized());
		callAnonymous(HttpMethod.GET, "/v1/notifications/unread-count", null).andExpect(status().isUnauthorized());
		callAnonymous(HttpMethod.PATCH, "/v1/notifications/1/read", null).andExpect(status().isUnauthorized());
		callAnonymous(HttpMethod.PATCH, "/v1/notifications/read-all", null).andExpect(status().isUnauthorized());
	}

	@Test
	void listIsRecipientScopedNewestFirstAndHidesInternalFields() throws Exception {
		long first = add(caller, 1L);
		long second = add(caller, 2L);
		add(other, 3L);

		callAuthenticated(HttpMethod.GET, "/v1/notifications", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.success").value(true))
				.andExpect(jsonPath("$.data.totalElements").value(2))
				.andExpect(jsonPath("$.data.content", hasSize(2)))
				.andExpect(jsonPath("$.data.content[0].id").value(second))
				.andExpect(jsonPath("$.data.content[1].id").value(first))
				.andExpect(jsonPath("$.data.content[0].type").value("TASK_ASSIGNED"))
				.andExpect(jsonPath("$.data.content[0].referenceType").value("TASK_ASSIGNMENT"))
				.andExpect(jsonPath("$.data.content[0].referenceId").value(2))
				.andExpect(jsonPath("$.data.content[0].isRead").value(false))
				.andExpect(jsonPath("$.data.content[0].readAt").value(nullValue()))
				.andExpect(jsonPath("$.data.content[0].createdAt").isNotEmpty())
				.andExpect(jsonPath("$.data.content[0].userId").doesNotExist())
				.andExpect(jsonPath("$.data.content[0].eventKey").doesNotExist());
	}

	@Test
	void sameCreatedAtIsOrderedByIdDescending() throws Exception {
		long a = add(caller, 1L);
		long b = add(caller, 2L);
		long c = add(caller, 3L);
		jdbc.update("UPDATE notifications SET created_at = ?", Timestamp.valueOf("2026-12-01 10:00:00"));

		callAuthenticated(HttpMethod.GET, "/v1/notifications", null)
				.andExpect(jsonPath("$.data.content[0].id").value(c))
				.andExpect(jsonPath("$.data.content[1].id").value(b))
				.andExpect(jsonPath("$.data.content[2].id").value(a));
	}

	@Test
	void paginationAndSizeLimits() throws Exception {
		for (long i = 1; i <= 3; i++) {
			add(caller, i);
		}
		callAuthenticated(HttpMethod.GET, "/v1/notifications?page=1&size=2", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.content", hasSize(1)))
				.andExpect(jsonPath("$.data.page").value(1))
				.andExpect(jsonPath("$.data.size").value(2))
				.andExpect(jsonPath("$.data.totalPages").value(2))
				.andExpect(jsonPath("$.data.last").value(true));
		callAuthenticated(HttpMethod.GET, "/v1/notifications?size=0", null).andExpect(status().isBadRequest());
		callAuthenticated(HttpMethod.GET, "/v1/notifications?size=101", null).andExpect(status().isBadRequest());
		callAuthenticated(HttpMethod.GET, "/v1/notifications?page=-1", null).andExpect(status().isBadRequest());
		callAuthenticated(HttpMethod.GET, "/v1/notifications?size=100", null).andExpect(status().isOk());
	}

	@Test
	void unreadCountCountsOnlyTheCallersUnreadRows() throws Exception {
		long mine = add(caller, 1L);
		add(caller, 2L);
		add(other, 3L);
		callAuthenticated(HttpMethod.GET, "/v1/notifications/unread-count", null)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.count").value(2));

		callAuthenticated(HttpMethod.PATCH, "/v1/notifications/" + mine + "/read", null)
				.andExpect(status().isNoContent());
		callAuthenticated(HttpMethod.GET, "/v1/notifications/unread-count", null)
				.andExpect(jsonPath("$.data.count").value(1));
	}

	@Test
	void markReadIsIdempotentAndKeepsTheFirstReadAt() throws Exception {
		long id = add(caller, 1L);
		callAuthenticated(HttpMethod.PATCH, "/v1/notifications/" + id + "/read", null)
				.andExpect(status().isNoContent());
		Timestamp firstReadAt = readAt(id);
		assertThat(firstReadAt).isNotNull();
		assertThat(jdbc.queryForObject("SELECT is_read FROM notifications WHERE id = ?", Boolean.class, id)).isTrue();

		callAuthenticated(HttpMethod.PATCH, "/v1/notifications/" + id + "/read", null)
				.andExpect(status().isNoContent());
		assertThat(readAt(id)).isEqualTo(firstReadAt);

		callAuthenticated(HttpMethod.GET, "/v1/notifications", null)
				.andExpect(jsonPath("$.data.content[0].isRead").value(true))
				.andExpect(jsonPath("$.data.content[0].readAt").isNotEmpty());
	}

	@Test
	void foreignAndMissingIdsAreTheSame404AndChangeNothing() throws Exception {
		long foreign = add(other, 1L);
		callAuthenticated(HttpMethod.PATCH, "/v1/notifications/" + foreign + "/read", null)
				.andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		callAuthenticated(HttpMethod.PATCH, "/v1/notifications/" + (foreign + 1000) + "/read", null)
				.andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
		assertThat(readAt(foreign)).isNull();
	}

	@Test
	void readAllUpdatesOnlyTheCallersUnreadRowsAndLaterRowsStayUnread() throws Exception {
		long mineRead = add(caller, 1L);
		add(caller, 2L);
		long foreign = add(other, 3L);
		callAuthenticated(HttpMethod.PATCH, "/v1/notifications/" + mineRead + "/read", null)
				.andExpect(status().isNoContent());
		Timestamp keptReadAt = readAt(mineRead);

		callAuthenticated(HttpMethod.PATCH, "/v1/notifications/read-all", null).andExpect(status().isNoContent());

		callAuthenticated(HttpMethod.GET, "/v1/notifications/unread-count", null)
				.andExpect(jsonPath("$.data.count").value(0));
		assertThat(readAt(mineRead)).isEqualTo(keptReadAt);
		assertThat(readAt(foreign)).isNull();
		callAs(other, HttpMethod.GET, "/v1/notifications/unread-count")
				.andExpect(jsonPath("$.data.count").value(1));

		add(caller, 4L);
		callAuthenticated(HttpMethod.GET, "/v1/notifications/unread-count", null)
				.andExpect(jsonPath("$.data.count").value(1));
		callAuthenticated(HttpMethod.PATCH, "/v1/notifications/read-all", null).andExpect(status().isNoContent());
		callAuthenticated(HttpMethod.PATCH, "/v1/notifications/read-all", null).andExpect(status().isNoContent());
	}

	private long add(User recipient, long referenceId) {
		notificationApi.notify(recipient.getId(), NotificationType.TASK_ASSIGNED, "Title " + referenceId, "Body",
				"TASK_ASSIGNMENT", referenceId);
		return jdbc.queryForObject("SELECT id FROM notifications WHERE user_id = ? AND reference_id = ?",
				Long.class, recipient.getId(), referenceId);
	}

	private Timestamp readAt(long id) {
		return jdbc.queryForObject("SELECT read_at FROM notifications WHERE id = ?", Timestamp.class, id);
	}

	private ResultActions callAs(User user, HttpMethod method, String uri) throws Exception {
		return mockMvc.perform(request(method, uri)
				.header(HttpHeaders.AUTHORIZATION, "Bearer " + jwtService.issue(user).value()));
	}
}
