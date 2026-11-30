package group16.webapp.modules.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.modules.auth.entity.PasswordResetToken;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.PasswordResetTokenRepository;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.support.MailIntegrationTest;
import jakarta.mail.internet.MimeMessage;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.ResultActions;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;

/**
 * UC-05 / BR-14 forgot + reset password through the real security filter chain (H2, test profile). The link is
 * emailed (GreenMail) since TV1 2026-11-30, never logged; a reset ends every older session.
 */
@ExtendWith(OutputCaptureExtension.class)
class PasswordResetControllerTests extends MailIntegrationTest {

	private static final String OLD_PASSWORD = "Password123@";
	private static final String NEW_PASSWORD = "NewPassword456#";
	private static final String INVALID_TOKEN_MESSAGE = "Reset link is invalid or expired. Please request a new one";

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private PasswordResetTokenRepository tokenRepository;

	@Autowired
	private PasswordEncoder passwordEncoder;

	private User user;

	@BeforeEach
	void setUp() {
		cleanUp();
		User anna = new User("anna@example.com", passwordEncoder.encode(OLD_PASSWORD), "Anna", null);
		anna.markEmailVerified(Instant.now());
		user = userRepository.save(anna);
	}

	/** Tokens reference users (FK): other test classes call userRepository.deleteAll(), so never leave tokens. */
	@AfterEach
	void cleanUp() {
		tokenRepository.deleteAll();
		userRepository.deleteAll();
	}

	// ---------- forgot ----------

	@Test
	void forgotReturnsSameAcceptedBodyForKnownAndUnknownEmail() throws Exception {
		String known = forgot("Anna@Example.COM").andExpect(status().isAccepted())
				.andReturn().getResponse().getContentAsString();
		String unknown = forgot("nobody@example.com").andExpect(status().isAccepted())
				.andReturn().getResponse().getContentAsString();

		assertThat(withoutTimestamp(known)).isEqualTo(withoutTimestamp(unknown));
		assertThat(known).contains("\"success\":true");
		assertThat(tokenRepository.findAll()).hasSize(1);
		// Only the registered address gets an email.
		awaitEmails(1);
		assertThat(emailsAfterQuietPeriod()).singleElement()
				.satisfies(m -> assertThat(recipient(m)).isEqualTo("anna@example.com"));
	}

	@Test
	void forgotStoresOnlyTheHashAndEmailsTheLinkWithoutLoggingIt(CapturedOutput output) throws Exception {
		forgot("anna@example.com").andExpect(status().isAccepted());

		MimeMessage email = awaitEmails(1).get(0);
		assertThat(recipient(email)).isEqualTo("anna@example.com");
		assertThat(email.getSubject()).isEqualTo("Đặt lại mật khẩu PlanWise");
		String rawToken = tokenIn(email);
		assertThat(text(email)).contains("http://localhost:5173/reset-password?token=" + rawToken)
				.contains("5 phút").contains("Anna");

		List<PasswordResetToken> tokens = tokenRepository.findAll();
		assertThat(tokens).hasSize(1);
		PasswordResetToken token = tokens.get(0);
		assertThat(token.getUserId()).isEqualTo(user.getId());
		assertThat(token.getTokenHash()).isEqualTo(sha256Hex(rawToken)).isNotEqualTo(rawToken);
		assertThat(token.getUsedAt()).isNull();
		assertThat(Duration.between(token.getCreatedAt(), token.getExpiresAt())).isEqualTo(Duration.ofMinutes(5));
		// The delivery is logged with kind and user id only (the log line is written right after SMTP accepted it).
		Thread.sleep(200);
		assertThat(output.getAll()).contains("Email password-reset sent for user id " + user.getId())
				.doesNotContain(rawToken)
				.doesNotContain("anna@example.com");
	}

	@Test
	void forgotDoesNothingForInactiveAccount() throws Exception {
		user.deactivate();
		userRepository.save(user);

		forgot("anna@example.com").andExpect(status().isAccepted());

		assertThat(tokenRepository.findAll()).isEmpty();
		assertThat(emailsAfterQuietPeriod()).isEmpty();
	}

	@Test
	void newRequestInvalidatesThePreviousLink() throws Exception {
		forgot("anna@example.com").andExpect(status().isAccepted());
		String first = tokenIn(awaitEmails(1).get(0));
		forgot("anna@example.com").andExpect(status().isAccepted());
		String second = tokenIn(awaitEmails(2).get(1));

		assertThat(second).isNotEqualTo(first);
		expectInvalidToken(reset(first, NEW_PASSWORD));
		reset(second, NEW_PASSWORD).andExpect(status().isNoContent());
	}

	@Test
	void forgotRejectsInvalidEmail() throws Exception {
		forgot("not-an-email").andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
		forgot("anna@example").andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.data.email").exists());
	}

	// ---------- reset ----------

	@Test
	void fullFlowChangesPasswordConsumesTokenAndEndsOlderSessions() throws Exception {
		String oldSession = accessToken(OLD_PASSWORD);
		me(oldSession).andExpect(status().isOk());
		forgot("anna@example.com").andExpect(status().isAccepted());
		String rawToken = tokenIn(awaitEmails(1).get(0));

		reset(rawToken, NEW_PASSWORD).andExpect(status().isNoContent());

		me(oldSession).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
		me(accessToken(NEW_PASSWORD)).andExpect(status().isOk());
		assertThat(userRepository.findById(user.getId()).orElseThrow().getTokenVersion()).isEqualTo(1);
		login(OLD_PASSWORD).andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));
		assertThat(tokenRepository.findAll()).singleElement()
				.satisfies(t -> assertThat(t.getUsedAt()).isNotNull());
	}

	@Test
	void resetAlsoConfirmsTheEmailOfAnUnverifiedAccount() throws Exception {
		User fresh = userRepository.save(new User("fresh@example.com", passwordEncoder.encode(OLD_PASSWORD), "F", null));
		String raw = storeToken(fresh, Instant.now().minusSeconds(60), Instant.now().plusSeconds(600));

		reset(raw, NEW_PASSWORD).andExpect(status().isNoContent());

		assertThat(userRepository.findById(fresh.getId()).orElseThrow().isEmailVerified()).isTrue();
	}

	@Test
	void tokenCanBeUsedOnlyOnce() throws Exception {
		String rawToken = storeToken(user, Instant.now().minusSeconds(60), Instant.now().plusSeconds(600));

		reset(rawToken, NEW_PASSWORD).andExpect(status().isNoContent());
		expectInvalidToken(reset(rawToken, "AnotherPassword789!"));

		login(NEW_PASSWORD).andExpect(status().isOk());
	}

	@Test
	void expiredTokenIsRejected() throws Exception {
		String rawToken = storeToken(user, Instant.now().minusSeconds(3600), Instant.now().minusSeconds(1));

		expectInvalidToken(reset(rawToken, NEW_PASSWORD));
		login(OLD_PASSWORD).andExpect(status().isOk());
	}

	@Test
	void unknownTokenIsRejected() throws Exception {
		expectInvalidToken(reset("this-token-was-never-issued", NEW_PASSWORD));
	}

	@Test
	void tokenOfDeactivatedAccountIsRejected() throws Exception {
		String rawToken = storeToken(user, Instant.now().minusSeconds(60), Instant.now().plusSeconds(600));
		user.deactivate();
		userRepository.save(user);

		expectInvalidToken(reset(rawToken, NEW_PASSWORD));
	}

	@Test
	void resetValidatesTheNewPassword() throws Exception {
		String rawToken = storeToken(user, Instant.now().minusSeconds(60), Instant.now().plusSeconds(600));

		reset(rawToken, "short").andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.data.newPassword").exists());
		// No special character / no uppercase / no digit: rejected before the token is looked at.
		for (String weak : List.of("NewPassword456", "newpassword456#", "NewPassword#")) {
			reset(rawToken, weak).andExpect(status().isBadRequest())
					.andExpect(jsonPath("$.data.newPassword")
							.value("must contain at least one uppercase letter, one digit and one special character"));
		}
		// 39 characters but 74 bytes in UTF-8 -> rejected by the service.
		reset(rawToken, "A1@" + "é".repeat(35) + "x").andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.data.newPassword").value("must be at most 72 bytes"));
		reset("", NEW_PASSWORD).andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.data.token").exists());

		// Rejected requests did not consume the token.
		reset(rawToken, NEW_PASSWORD).andExpect(status().isNoContent());
	}

	// ---------- helpers ----------

	private ResultActions forgot(String email) throws Exception {
		return mockMvc.perform(post("/v1/auth/password/forgot").contentType(MediaType.APPLICATION_JSON)
				.content("{\"email\":\"" + email + "\"}"));
	}

	private ResultActions reset(String token, String newPassword) throws Exception {
		return mockMvc.perform(post("/v1/auth/password/reset").contentType(MediaType.APPLICATION_JSON)
				.content("{\"token\":\"" + token + "\",\"newPassword\":\"" + newPassword + "\"}"));
	}

	private ResultActions login(String password) throws Exception {
		return mockMvc.perform(post("/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
				.content("{\"email\":\"anna@example.com\",\"password\":\"" + password + "\"}"));
	}

	private String accessToken(String password) throws Exception {
		String body = login(password).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
		return JsonPath.read(body, "$.data.accessToken");
	}

	private ResultActions me(String accessToken) throws Exception {
		return mockMvc.perform(get("/v1/users/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken));
	}

	private static void expectInvalidToken(ResultActions result) throws Exception {
		result.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.success").value(false))
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.message").value(INVALID_TOKEN_MESSAGE))
				.andExpect(jsonPath("$.data.token").value("invalid or expired"));
	}

	/** Stores a token with a known raw value, as the service would (hash only). */
	private String storeToken(User owner, Instant createdAt, Instant expiresAt) {
		String raw = "test-raw-token-" + System.nanoTime();
		tokenRepository.save(new PasswordResetToken(owner.getId(), sha256Hex(raw), createdAt, expiresAt));
		return raw;
	}

	private static String withoutTimestamp(String body) {
		return body.replaceAll("\"timestamp\":\"[^\"]*\"", "");
	}

	private static String sha256Hex(String value) {
		try {
			return HexFormat.of().formatHex(
					MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
		} catch (Exception e) {
			throw new IllegalStateException(e);
		}
	}
}
