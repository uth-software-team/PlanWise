package group16.webapp.modules.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import group16.webapp.modules.auth.entity.PasswordResetToken;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.PasswordResetTokenRepository;
import group16.webapp.modules.auth.repository.UserRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** UC-05 / BR-14 forgot + reset password through the real security filter chain (H2, test profile). */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@ExtendWith(OutputCaptureExtension.class)
class PasswordResetControllerTests {

	private static final String OLD_PASSWORD = "Password123@";
	private static final String NEW_PASSWORD = "NewPassword456#";
	private static final String INVALID_TOKEN_MESSAGE = "Reset link is invalid or expired. Please request a new one";
	private static final Pattern LOGGED_TOKEN = Pattern.compile("/reset-password\\?token=([A-Za-z0-9_-]{43})");

	@Autowired
	private MockMvc mockMvc;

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
		user = userRepository.save(new User("anna@example.com", passwordEncoder.encode(OLD_PASSWORD), "Anna", null));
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
	}

	@Test
	void forgotStoresOnlyTheHashAndLogsTheLink(CapturedOutput output) throws Exception {
		forgot("anna@example.com").andExpect(status().isAccepted());

		String rawToken = loggedToken(output);
		List<PasswordResetToken> tokens = tokenRepository.findAll();
		assertThat(tokens).hasSize(1);
		PasswordResetToken token = tokens.get(0);
		assertThat(token.getUserId()).isEqualTo(user.getId());
		assertThat(token.getTokenHash()).isEqualTo(sha256Hex(rawToken)).isNotEqualTo(rawToken);
		assertThat(token.getUsedAt()).isNull();
		assertThat(Duration.between(token.getCreatedAt(), token.getExpiresAt())).isEqualTo(Duration.ofMinutes(30));
		assertThat(output.getAll()).doesNotContain("anna@example.com");
		assertThat(output.getAll()).contains("http://localhost:5173/reset-password?token=" + rawToken);
	}

	@Test
	void forgotDoesNothingForInactiveAccount() throws Exception {
		user.deactivate();
		userRepository.save(user);

		forgot("anna@example.com").andExpect(status().isAccepted());

		assertThat(tokenRepository.findAll()).isEmpty();
	}

	@Test
	void newRequestInvalidatesThePreviousLink(CapturedOutput output) throws Exception {
		forgot("anna@example.com").andExpect(status().isAccepted());
		String first = loggedToken(output);
		forgot("anna@example.com").andExpect(status().isAccepted());
		String second = lastLoggedToken(output);
		assertThat(second).isNotEqualTo(first);

		expectInvalidToken(reset(first, NEW_PASSWORD));
		reset(second, NEW_PASSWORD).andExpect(status().isNoContent());
	}

	@Test
	void forgotRejectsInvalidEmail() throws Exception {
		forgot("not-an-email").andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"));
	}

	// ---------- reset ----------

	@Test
	void fullFlowChangesPasswordAndConsumesToken(CapturedOutput output) throws Exception {
		forgot("anna@example.com").andExpect(status().isAccepted());
		String rawToken = loggedToken(output);

		reset(rawToken, NEW_PASSWORD).andExpect(status().isNoContent());

		login(NEW_PASSWORD).andExpect(status().isOk());
		login(OLD_PASSWORD).andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));
		assertThat(tokenRepository.findAll()).singleElement()
				.satisfies(t -> assertThat(t.getUsedAt()).isNotNull());
	}

	@Test
	void tokenCanBeUsedOnlyOnce() throws Exception {
		String rawToken = storeToken(Instant.now().minusSeconds(60), Instant.now().plusSeconds(600));

		reset(rawToken, NEW_PASSWORD).andExpect(status().isNoContent());
		expectInvalidToken(reset(rawToken, "AnotherPassword789!"));

		login(NEW_PASSWORD).andExpect(status().isOk());
	}

	@Test
	void expiredTokenIsRejected() throws Exception {
		String rawToken = storeToken(Instant.now().minusSeconds(3600), Instant.now().minusSeconds(1));

		expectInvalidToken(reset(rawToken, NEW_PASSWORD));
		login(OLD_PASSWORD).andExpect(status().isOk());
	}

	@Test
	void unknownTokenIsRejected() throws Exception {
		expectInvalidToken(reset("this-token-was-never-issued", NEW_PASSWORD));
	}

	@Test
	void tokenOfDeactivatedAccountIsRejected() throws Exception {
		String rawToken = storeToken(Instant.now().minusSeconds(60), Instant.now().plusSeconds(600));
		user.deactivate();
		userRepository.save(user);

		expectInvalidToken(reset(rawToken, NEW_PASSWORD));
	}

	@Test
	void resetValidatesTheNewPassword() throws Exception {
		String rawToken = storeToken(Instant.now().minusSeconds(60), Instant.now().plusSeconds(600));

		reset(rawToken, "short").andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.data.newPassword").exists());
		// 37 two-byte characters: within 72 characters but 74 bytes in UTF-8 -> rejected by the service.
		reset(rawToken, "é".repeat(37)).andExpect(status().isBadRequest())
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

	private static void expectInvalidToken(ResultActions result) throws Exception {
		result.andExpect(status().isBadRequest())
				.andExpect(jsonPath("$.success").value(false))
				.andExpect(jsonPath("$.code").value("INVALID_INPUT"))
				.andExpect(jsonPath("$.message").value(INVALID_TOKEN_MESSAGE))
				.andExpect(jsonPath("$.data.token").value("invalid or expired"));
	}

	/** Stores a token with a known raw value, as the service would (hash only). */
	private String storeToken(Instant createdAt, Instant expiresAt) {
		String raw = "test-raw-token-" + System.nanoTime();
		tokenRepository.save(new PasswordResetToken(user.getId(), sha256Hex(raw), createdAt, expiresAt));
		return raw;
	}

	private static String loggedToken(CapturedOutput output) {
		Matcher matcher = LOGGED_TOKEN.matcher(output.getAll());
		assertThat(matcher.find()).as("reset link logged").isTrue();
		return matcher.group(1);
	}

	private static String lastLoggedToken(CapturedOutput output) {
		Matcher matcher = LOGGED_TOKEN.matcher(output.getAll());
		String last = null;
		while (matcher.find()) {
			last = matcher.group(1);
		}
		assertThat(last).as("reset link logged").isNotNull();
		return last;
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
