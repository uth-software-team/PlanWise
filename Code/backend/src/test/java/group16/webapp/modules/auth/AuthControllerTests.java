package group16.webapp.modules.auth;

import com.jayway.jsonpath.JsonPath;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.EmailVerificationTokenRepository;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.support.MailIntegrationTest;
import jakarta.mail.internet.MimeMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.ResultActions;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * UC-05 register / login / logout through the real security filter chain (H2, test profile), with email
 * verification (TV1 2026-11-30): emails are delivered to GreenMail and read back like a user would.
 */
class AuthControllerTests extends MailIntegrationTest {

	private static final String PASSWORD = "Password123@";

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private EmailVerificationTokenRepository verificationTokens;

	@Autowired
	private PasswordEncoder passwordEncoder;

	@Autowired
	private JwtDecoder jwtDecoder;

	@BeforeEach
	void cleanUsers() {
		verificationTokens.deleteAll();
		userRepository.deleteAll();
	}

	// ---------- register ----------

	@Test
	void registerReturns202CreatesUnverifiedAccountAndEmailsTheLink() throws Exception {
		register("Anna@Example.COM", PASSWORD, "  Anna Nguyen ", null)
				.andExpect(status().isAccepted())
				.andExpect(jsonPath("$.success").value(true))
				.andExpect(jsonPath("$.message").value("If the email can be used, a confirmation link has been sent. Please check your inbox"))
				.andExpect(jsonPath("$.data").doesNotExist())
				.andExpect(content().string(not(containsString(PASSWORD))));

		User user = userRepository.findByEmail("anna@example.com").orElseThrow();
		assertThat(user.getFullName()).isEqualTo("Anna Nguyen");
		assertThat(user.getTimezone()).isEqualTo("Asia/Ho_Chi_Minh");
		assertThat(user.getPasswordHash()).isNotEqualTo(PASSWORD).startsWith("$2");
		assertThat(user.isEmailVerified()).isFalse();
		assertThat(user.getTokenVersion()).isZero();

		MimeMessage email = awaitEmails(1).get(0);
		assertThat(recipient(email)).isEqualTo("anna@example.com");
		assertThat(email.getSubject()).isEqualTo("Xác nhận email tài khoản PlanWise");
		String token = tokenIn(email);
		assertThat(text(email)).contains("http://localhost:5173/verify-email#token=" + token)
				.contains("Anna Nguyen").doesNotContain(PASSWORD);
		assertThat(html(email)).contains("http://localhost:5173/verify-email#token=" + token);
		// Only the hash is stored.
		assertThat(verificationTokens.findAll()).singleElement().satisfies(t -> {
			assertThat(t.getUserId()).isEqualTo(user.getId());
			assertThat(t.getTokenHash()).hasSize(64).isNotEqualTo(token);
			assertThat(Duration.between(t.getCreatedAt(), t.getExpiresAt())).isEqualTo(Duration.ofMinutes(5));
		});
	}

	@Test
	void registerAcceptsValidTimezone() throws Exception {
		register("tz@example.com", PASSWORD, "Tz", "Europe/Paris").andExpect(status().isAccepted());
		assertThat(userRepository.findByEmail("tz@example.com").orElseThrow().getTimezone()).isEqualTo("Europe/Paris");
		// Wait for its verification email, so it cannot arrive during the next test.
		awaitEmails(1);
	}

	@Test
	void registerWithTakenEmailAnswersTheSameAndEmailsTheOwnerInstead() throws Exception {
		User owner = verifiedUser("anna@example.com", PASSWORD);
		String hashBefore = owner.getPasswordHash();

		String taken = withoutTimestamp(register("ANNA@example.com", "OtherPass123!", "Other", null)
				.andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString());
		String fresh = withoutTimestamp(register("new@example.com", PASSWORD, "New", null)
				.andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString());
		assertThat(taken).isEqualTo(fresh);

		assertThat(userRepository.count()).isEqualTo(2);
		User after = userRepository.findByEmail("anna@example.com").orElseThrow();
		assertThat(after.getPasswordHash()).isEqualTo(hashBefore);
		assertThat(after.getFullName()).isEqualTo("Anna");

		List<MimeMessage> emails = awaitEmails(2);
		MimeMessage toOwner = emails.stream().filter(m -> uncheckedRecipient(m).equals("anna@example.com"))
				.findFirst().orElseThrow();
		assertThat(toOwner.getSubject()).isEqualTo("Bạn đã có tài khoản PlanWise");
		assertThat(text(toOwner)).contains("http://localhost:5173/login")
				.contains("http://localhost:5173/forgot-password").doesNotContain("token=");
	}

	@Test
	void registerAgainBeforeConfirmingSendsANewLinkAndKeepsTheFirstPassword() throws Exception {
		register("anna@example.com", PASSWORD, "Anna", null).andExpect(status().isAccepted());
		String first = tokenIn(awaitEmails(1).get(0));

		register("anna@example.com", "AttackerPass1!", "Mallory", null).andExpect(status().isAccepted());
		String second = tokenIn(awaitEmails(2).get(1));

		assertThat(second).isNotEqualTo(first);
		verify(first).andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.token").exists());
		verify(second).andExpect(status().isNoContent());
		accessToken("anna@example.com", PASSWORD);
		login("anna@example.com", "AttackerPass1!").andExpect(status().isUnauthorized());
		assertThat(userRepository.findByEmail("anna@example.com").orElseThrow().getFullName()).isEqualTo("Anna");
	}

	@Test
	void registerWithInvalidFieldsReturns400() throws Exception {
		register("not-an-email", PASSWORD, "Anna", null)
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.email").exists());
		// Strict: surrounding spaces are rejected by @Email (the frontend trims before sending).
		register(" a@example.com ", PASSWORD, "Anna", null)
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.email").exists());
		register("a@example.com", "short1", "Anna", null)
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.password").exists());
		register("a@example.com", "x".repeat(73), "Anna", null)
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.password").exists());
		register("a@localhost", PASSWORD, "Anna", null)
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.email").exists());
		register("a@example.c", PASSWORD, "Anna", null)
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.email").exists());
		register("a@example.com", PASSWORD, "   ", null)
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.fullName").exists());
		register("a@example.com", PASSWORD, "x".repeat(101), null)
				.andExpect(status().isBadRequest()).andExpect(jsonPath("$.data.fullName").exists());
		register("a@example.com", PASSWORD, "Anna", "Mars/Olympus")
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.data.timezone").exists());
		assertThat(userRepository.count()).isZero();
		assertThat(emailsAfterQuietPeriod()).isEmpty();
	}

	@Test
	void registerRequiresUppercaseDigitAndSpecialCharacter() throws Exception {
		String rule = "must contain at least one uppercase letter, one digit and one special character";
		for (String weak : List.of("password123@", "Password@abc", "Password1234", "Pass word12")) {
			register("a@example.com", weak, "Anna", null)
					.andExpect(status().isBadRequest())
					.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
					.andExpect(jsonPath("$.data.password").value(rule));
		}
		assertThat(userRepository.count()).isZero();
		// Exactly 8 characters, a Vietnamese uppercase letter counts.
		register("a@example.com", "Ăbcd@123", "Anna", null).andExpect(status().isAccepted());
		assertThat(userRepository.count()).isOne();
		// Wait for the verification email so it is not delivered during the next test.
		assertThat(awaitEmails(1)).hasSize(1);
	}

	@Test
	void registerRejectsPasswordOver72Bytes() throws Exception {
		// 33 characters but 93 UTF-8 bytes: passes @Size and the character rule, rejected by the BCrypt byte limit.
		register("a@example.com", "A1@" + "ệ".repeat(30), "Anna", null)
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.data.password").exists());
	}

	// ---------- email verification ----------

	@Test
	void unverifiedAccountCannotSignInUntilTheLinkIsConfirmed() throws Exception {
		register("anna@example.com", PASSWORD, "Anna", null).andExpect(status().isAccepted());
		String token = tokenIn(awaitEmails(1).get(0));

		login("anna@example.com", PASSWORD)
				.andExpect(status().isForbidden())
				.andExpect(jsonPath("$.code").value("EMAIL_NOT_VERIFIED"))
				.andExpect(jsonPath("$.data").doesNotExist());
		// A wrong password still gets the usual 401, so 403 never confirms an account to someone guessing.
		expectInvalidCredentials(login("anna@example.com", "WrongPassword1"));

		verify(token).andExpect(status().isNoContent()).andExpect(content().string(""));
		User user = userRepository.findByEmail("anna@example.com").orElseThrow();
		assertThat(user.isEmailVerified()).isTrue();
		assertThat(verificationTokens.findAll()).singleElement().satisfies(t -> assertThat(t.getUsedAt()).isNotNull());
		accessToken("anna@example.com", PASSWORD);
	}

	@Test
	void verificationLinkWorksOnlyOnce() throws Exception {
		register("anna@example.com", PASSWORD, "Anna", null).andExpect(status().isAccepted());
		String token = tokenIn(awaitEmails(1).get(0));
		verify(token).andExpect(status().isNoContent());
		expectInvalidVerificationToken(verify(token));
	}

	@Test
	void unknownExpiredAndDeactivatedTokensGetTheSame400() throws Exception {
		expectInvalidVerificationToken(verify("this-token-was-never-issued"));

		register("late@example.com", PASSWORD, "Late", null).andExpect(status().isAccepted());
		String late = tokenIn(awaitEmails(1).get(0));
		verificationTokens.findAll().forEach(t -> {
			verificationTokens.delete(t);
			verificationTokens.save(new group16.webapp.modules.auth.entity.EmailVerificationToken(t.getUserId(),
					t.getTokenHash(), Instant.now().minus(Duration.ofDays(2)), Instant.now().minusSeconds(1)));
		});
		expectInvalidVerificationToken(verify(late));

		register("off@example.com", PASSWORD, "Off", null).andExpect(status().isAccepted());
		String off = tokenIn(awaitEmails(2).get(1));
		User inactive = userRepository.findByEmail("off@example.com").orElseThrow();
		inactive.deactivate();
		userRepository.save(inactive);
		expectInvalidVerificationToken(verify(off));
		assertThat(userRepository.findByEmail("off@example.com").orElseThrow().isEmailVerified()).isFalse();
	}

	@Test
	void verifyRejectsBlankToken() throws Exception {
		mockMvc.perform(post("/v1/auth/email/verify").contentType(MediaType.APPLICATION_JSON).content("{\"token\":\" \"}"))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.data.token").exists());
	}

	@Test
	void resendAnswersTheSameForEveryEmailAndOnlyMailsUnconfirmedAccounts() throws Exception {
		register("anna@example.com", PASSWORD, "Anna", null).andExpect(status().isAccepted());
		String first = tokenIn(awaitEmails(1).get(0));
		verifiedUser("done@example.com", PASSWORD);

		String unconfirmed = withoutTimestamp(resend("ANNA@example.com"));
		String confirmed = withoutTimestamp(resend("done@example.com"));
		String unknown = withoutTimestamp(resend("nobody@example.com"));
		assertThat(confirmed).isEqualTo(unconfirmed);
		assertThat(unknown).isEqualTo(unconfirmed);

		List<MimeMessage> emails = awaitEmails(2);
		assertThat(emailsAfterQuietPeriod()).hasSize(2);
		assertThat(recipient(emails.get(1))).isEqualTo("anna@example.com");
		String second = tokenIn(emails.get(1));
		expectInvalidVerificationToken(verify(first));
		verify(second).andExpect(status().isNoContent());
	}

	@Test
	void resendRejectsInvalidEmail() throws Exception {
		mockMvc.perform(post("/v1/auth/email/verification/resend").contentType(MediaType.APPLICATION_JSON)
						.content("{\"email\":\"not-an-email\"}"))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.data.email").exists());
		mockMvc.perform(post("/v1/auth/email/verification/resend").contentType(MediaType.APPLICATION_JSON)
						.content("{\"email\":\"a@localhost\"}"))
				.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.data.email").exists());
	}

	// ---------- login ----------

	@Test
	void loginReturnsTokenValidFor24HoursWithTheTokenVersion() throws Exception {
		Long userId = verifiedUser("anna@example.com", PASSWORD).getId();

		String body = login(" ANNA@example.com ", PASSWORD)
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.data.tokenType").value("Bearer"))
				.andExpect(jsonPath("$.data.expiresAt").exists())
				.andExpect(jsonPath("$.data.user.email").value("anna@example.com"))
				.andReturn().getResponse().getContentAsString();

		Jwt jwt = jwtDecoder.decode(JsonPath.read(body, "$.data.accessToken"));
		assertThat(jwt.getSubject()).isEqualTo(String.valueOf(userId));
		assertThat(jwt.getClaimAsString("email")).isEqualTo("anna@example.com");
		assertThat(((Number) jwt.getClaim("tv")).intValue()).isZero();
		assertThat(jwt.getClaims()).doesNotContainKey("roles");
		assertThat(Duration.between(jwt.getIssuedAt(), jwt.getExpiresAt())).isEqualTo(Duration.ofHours(24));
	}

	@Test
	void issuedTokenPassesSecurityAndLogoutReturns204() throws Exception {
		verifiedUser("anna@example.com", PASSWORD);
		String token = accessToken("anna@example.com", PASSWORD);

		mockMvc.perform(post("/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
				.andExpect(status().isNoContent())
				.andExpect(content().string(""));
		// Authenticated request to an unmapped path reaches MVC (404), i.e. it was not rejected with 401.
		mockMvc.perform(get("/v1/not-mapped").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
				.andExpect(status().isNotFound());
	}

	@Test
	void wrongPasswordUnknownEmailAndInactiveUserGetTheSame401() throws Exception {
		verifiedUser("anna@example.com", PASSWORD);
		User inactive = verifiedUser("off@example.com", PASSWORD);
		inactive.deactivate();
		userRepository.save(inactive);

		String wrongPassword = expectInvalidCredentials(login("anna@example.com", "WrongPassword1"));
		String unknownEmail = expectInvalidCredentials(login("nobody@example.com", PASSWORD));
		String inactiveUser = expectInvalidCredentials(login("off@example.com", PASSWORD));

		assertThat(unknownEmail).isEqualTo(wrongPassword);
		assertThat(inactiveUser).isEqualTo(wrongPassword);
	}

	@Test
	void loginWithBlankFieldsReturns400() throws Exception {
		login("", "").andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.data.email").exists())
				.andExpect(jsonPath("$.data.password").exists());
	}

	// ---------- helpers ----------

	private User verifiedUser(String email, String password) {
		User user = new User(email, passwordEncoder.encode(password), "Anna", null);
		user.markEmailVerified(Instant.now());
		return userRepository.saveAndFlush(user);
	}

	private ResultActions register(String email, String password, String fullName, String timezone) throws Exception {
		String tz = timezone == null ? "null" : "\"" + timezone + "\"";
		String json = "{\"email\":\"%s\",\"password\":\"%s\",\"fullName\":\"%s\",\"timezone\":%s}"
				.formatted(email, password, fullName, tz);
		return mockMvc.perform(post("/v1/auth/register").contentType(MediaType.APPLICATION_JSON).content(json));
	}

	private ResultActions verify(String token) throws Exception {
		return mockMvc.perform(post("/v1/auth/email/verify").contentType(MediaType.APPLICATION_JSON)
				.content("{\"token\":\"" + token + "\"}"));
	}

	private String resend(String email) throws Exception {
		return mockMvc.perform(post("/v1/auth/email/verification/resend").contentType(MediaType.APPLICATION_JSON)
						.content("{\"email\":\"" + email + "\"}"))
				.andExpect(status().isAccepted())
				.andExpect(jsonPath("$.message").value("If the email belongs to an unconfirmed account, a new confirmation link has been sent"))
				.andReturn().getResponse().getContentAsString();
	}

	private ResultActions login(String email, String password) throws Exception {
		String json = "{\"email\":\"%s\",\"password\":\"%s\"}".formatted(email, password);
		return mockMvc.perform(post("/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(json));
	}

	private String accessToken(String email, String password) throws Exception {
		String body = login(email, password).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
		return JsonPath.read(body, "$.data.accessToken");
	}

	/** Returns the message so callers can compare that all failure causes look identical. */
	private String expectInvalidCredentials(ResultActions result) throws Exception {
		String body = result.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"))
				.andExpect(jsonPath("$.data").doesNotExist())
				.andReturn().getResponse().getContentAsString();
		return JsonPath.read(body, "$.message");
	}

	private static void expectInvalidVerificationToken(ResultActions result) throws Exception {
		result.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.message").value(
						"Verification link is invalid or expired. Please request a new one"))
				.andExpect(jsonPath("$.data.token").value("invalid or expired"));
	}

	private static String withoutTimestamp(String body) {
		return body.replaceAll("\"timestamp\":\"[^\"]*\"", "");
	}

	private static String uncheckedRecipient(MimeMessage message) {
		try {
			return recipient(message);
		} catch (Exception e) {
			throw new IllegalStateException(e);
		}
	}
}
