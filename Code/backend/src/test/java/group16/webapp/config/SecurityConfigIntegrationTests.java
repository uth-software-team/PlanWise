package group16.webapp.config;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

import java.util.UUID;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.JwtService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/**
 * Security filter chain behaviour, end to end through MockMvc (paths are relative to the /api context path).
 * Uses real HS256 tokens signed by the application's JwtEncoder, so the decoder configuration is exercised too.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestPropertySource(properties = "app.cors.allowed-origins=http://localhost:5173")
class SecurityConfigIntegrationTests {

	private static final String PROTECTED_PATH = "/v1/tasks";
	/** Protected (not public) but never mapped to a controller, so passing the filter ends in 404. */
	private static final String UNMAPPED_PROTECTED_PATH = "/v1/security-probe-unmapped";
	private static final String ALLOWED_ORIGIN = "http://localhost:5173";

	@Autowired
	private MockMvc mockMvc;

	@Autowired
	private JwtEncoder jwtEncoder;

	@Autowired
	private UserRepository userRepository;

	private final java.util.List<Long> createdUserIds = new java.util.ArrayList<>();

	@AfterEach
	void deleteCreatedUsers() {
		userRepository.deleteAllById(createdUserIds);
		createdUserIds.clear();
	}

	@Test
	void protectedEndpointWithoutTokenReturns401Envelope() throws Exception {
		mockMvc.perform(get(PROTECTED_PATH))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.success").value(false))
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"))
				.andExpect(jsonPath("$.data").doesNotExist());
	}

	@Test
	void malformedTokenReturns401() throws Exception {
		mockMvc.perform(get(PROTECTED_PATH).header(HttpHeaders.AUTHORIZATION, "Bearer not-a-jwt"))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
	}

	@Test
	void expiredTokenReturns401() throws Exception {
		Instant past = Instant.now().minus(2, ChronoUnit.HOURS);
		String token = token(activeUserId(), past, past.plus(1, ChronoUnit.HOURS));

		mockMvc.perform(get(PROTECTED_PATH).header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
	}

	@Test
	void validTokenPassesSecurityFilter() throws Exception {
		Instant now = Instant.now();
		String token = token(activeUserId(), now, now.plus(5, ChronoUnit.MINUTES));

		// No controller is mapped there, so an authenticated request reaches MVC and gets 404 (not 401).
		mockMvc.perform(get(UNMAPPED_PROTECTED_PATH).header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
				.andExpect(status().isNotFound())
				.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
	}

	@Test
	void tokenIsRejectedAfterItsAccountIsDeactivated() throws Exception {
		User user = userRepository.saveAndFlush(new User(
				"jwt-" + UUID.randomUUID() + "@example.com", "$2a$10$hash", "Jwt Probe", null));
		createdUserIds.add(user.getId());
		Instant now = Instant.now();
		String token = token(user.getId(), now, now.plus(5, ChronoUnit.MINUTES));

		mockMvc.perform(get(UNMAPPED_PROTECTED_PATH).header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
				.andExpect(status().isNotFound());

		user.deactivate();
		userRepository.saveAndFlush(user);

		mockMvc.perform(get(UNMAPPED_PROTECTED_PATH).header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.success").value(false))
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"))
				.andExpect(jsonPath("$.data").doesNotExist());
	}

	@Test
	void tokenForMissingAccountReturns401Envelope() throws Exception {
		long deletedId = activeUserId();
		userRepository.deleteById(deletedId);
		Instant now = Instant.now();
		String token = token(deletedId, now, now.plus(5, ChronoUnit.MINUTES));

		mockMvc.perform(get(UNMAPPED_PROTECTED_PATH).header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.success").value(false))
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"))
				.andExpect(jsonPath("$.data").doesNotExist());
	}

	@Test
	void tokenWithNonPositiveOrNonNumericSubjectReturns401() throws Exception {
		Instant now = Instant.now();
		for (String subject : new String[] {"abc", "0", "-1"}) {
			String token = token(subject, JwtService.ISSUER, now, now.plus(5, ChronoUnit.MINUTES));
			mockMvc.perform(get(UNMAPPED_PROTECTED_PATH).header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
					.andExpect(status().isUnauthorized())
					.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
		}
	}

	@Test
	void registerLoginAndPasswordEndpointsArePublic() throws Exception {
		// GET is not mapped -> 405 (or 404 for an unmapped password/** path) proves the request was not blocked with 401.
		mockMvc.perform(get("/v1/auth/login")).andExpect(status().isMethodNotAllowed());
		mockMvc.perform(get("/v1/auth/register")).andExpect(status().isMethodNotAllowed());
		mockMvc.perform(get("/v1/auth/password/forgot")).andExpect(status().isMethodNotAllowed());
		mockMvc.perform(get("/v1/auth/password/reset")).andExpect(status().isMethodNotAllowed());
		mockMvc.perform(get("/v1/auth/password/unknown")).andExpect(status().isNotFound());
	}

	@Test
	void logoutRequiresToken() throws Exception {
		mockMvc.perform(post("/v1/auth/logout"))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
	}

	@Test
	void openApiDocsArePublic() throws Exception {
		mockMvc.perform(get("/v3/api-docs"))
				.andExpect(status().isOk())
				.andExpect(jsonPath("$.info.title").value("PlanWise API"));
	}

	@Test
	void corsPreflightFromAllowedOriginIsAccepted() throws Exception {
		mockMvc.perform(options(PROTECTED_PATH)
						.header(HttpHeaders.ORIGIN, ALLOWED_ORIGIN)
						.header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
						.header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "Authorization, Content-Type"))
				.andExpect(status().isOk())
				.andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, ALLOWED_ORIGIN))
				.andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS, "true"));
	}

	@Test
	void corsPreflightFromUnknownOriginIsRejected() throws Exception {
		mockMvc.perform(options(PROTECTED_PATH)
						.header(HttpHeaders.ORIGIN, "http://evil.example")
						.header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST"))
				.andExpect(status().isForbidden())
				.andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
	}

	@Test
	void tokenFromAnotherIssuerReturns401() throws Exception {
		Instant now = Instant.now();
		String token = token(activeUserId(), "someone-else", now, now.plus(5, ChronoUnit.MINUTES));

		mockMvc.perform(get(UNMAPPED_PROTECTED_PATH).header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
	}

	@Test
	void tokenWithoutIssuerReturns401() throws Exception {
		Instant now = Instant.now();
		String token = token(activeUserId(), null, now, now.plus(5, ChronoUnit.MINUTES));

		mockMvc.perform(get(UNMAPPED_PROTECTED_PATH).header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
				.andExpect(status().isUnauthorized())
				.andExpect(jsonPath("$.code").value("UNAUTHENTICATED"));
	}

	private String token(long userId, Instant issuedAt, Instant expiresAt) {
		return token(userId, JwtService.ISSUER, issuedAt, expiresAt);
	}

	/** Persists an active account in the isolated test database and returns its generated id. */
	private long activeUserId() {
		User user = userRepository.saveAndFlush(new User(
				"jwt-" + UUID.randomUUID() + "@example.com", "$2a$10$hash", "Jwt Probe", null));
		createdUserIds.add(user.getId());
		return user.getId();
	}

	/** {@code issuer == null} leaves the "iss" claim out. */
	private String token(long userId, String issuer, Instant issuedAt, Instant expiresAt) {
		return token(String.valueOf(userId), issuer, issuedAt, expiresAt);
	}

	private String token(String subject, String issuer, Instant issuedAt, Instant expiresAt) {
		JwtClaimsSet.Builder builder = JwtClaimsSet.builder()
				.subject(subject)
				.issuedAt(issuedAt)
				.expiresAt(expiresAt);
		if (issuer != null) {
			builder.issuer(issuer);
		}
		JwtClaimsSet claims = builder.build();
		JwsHeader header = JwsHeader.with(MacAlgorithm.HS256).build();
		return jwtEncoder.encode(JwtEncoderParameters.from(header, claims)).getTokenValue();
	}

}
