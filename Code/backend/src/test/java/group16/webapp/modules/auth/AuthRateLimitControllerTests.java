package group16.webapp.modules.auth;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.EmailVerificationTokenRepository;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.support.MailIntegrationTest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.ResultActions;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** SA-01 limits through HTTP, with small limits in their own context (TV1 2026-11-30). */
@TestPropertySource(properties = {
		"app.auth.rate-limit.ip-requests-per-hour=2",
		"app.auth.rate-limit.login-per-ip=3",
		"app.auth.rate-limit.login-per-email=2",
		"app.auth.rate-limit.email-cooldown=60s",
		"app.auth.rate-limit.emails-per-hour=5"
})
class AuthRateLimitControllerTests extends MailIntegrationTest {

	@Autowired
	private UserRepository userRepository;

	@Autowired
	private EmailVerificationTokenRepository verificationTokens;

	@Autowired
	private PasswordEncoder passwordEncoder;

	@BeforeEach
	void cleanUsers() {
		verificationTokens.deleteAll();
		userRepository.deleteAll();
	}

	@Test
	void thirdRegisterFromTheSameIpWithinAnHourGets429() throws Exception {
		register("a@example.com").andExpect(status().isAccepted());
		register("b@example.com").andExpect(status().isAccepted());
		register("c@example.com")
				.andExpect(status().isTooManyRequests())
				.andExpect(jsonPath("$.success").value(false))
				.andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));
		assertThat(userRepository.findByEmail("c@example.com")).isEmpty();
		awaitEmails(2);
	}

	@Test
	void loginIsLimitedPerEmailEvenForUnknownAddresses() throws Exception {
		login("nobody@example.com").andExpect(status().isUnauthorized());
		login("nobody@example.com").andExpect(status().isUnauthorized());
		login("nobody@example.com").andExpect(status().isTooManyRequests())
				.andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));
	}

	@Test
	void resendWithinTheCooldownAnswersTheSameButSendsNothing() throws Exception {
		User user = userRepository.save(new User("anna@example.com", passwordEncoder.encode("Password123@"), "A", null));
		assertThat(user.isEmailVerified()).isFalse();

		resend("anna@example.com").andExpect(status().isAccepted());
		awaitEmails(1);
		resend("anna@example.com").andExpect(status().isAccepted());

		assertThat(emailsAfterQuietPeriod()).hasSize(1);
		assertThat(verificationTokens.findAll()).hasSize(1);
	}

	@Test
	void verifiedUserIsNotAffectedByOtherAddressesLimits() throws Exception {
		User user = new User("ok@example.com", passwordEncoder.encode("Password123@"), "Ok", null);
		user.markEmailVerified(Instant.now());
		userRepository.save(user);
		login("someone@example.com").andExpect(status().isUnauthorized());
		mockMvc.perform(post("/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
						.content("{\"email\":\"ok@example.com\",\"password\":\"Password123@\"}"))
				.andExpect(status().isOk());
	}

	private ResultActions register(String email) throws Exception {
		return mockMvc.perform(post("/v1/auth/register").contentType(MediaType.APPLICATION_JSON)
				.content("{\"email\":\"" + email + "\",\"password\":\"Password123@\",\"fullName\":\"X\"}"));
	}

	private ResultActions login(String email) throws Exception {
		return mockMvc.perform(post("/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
				.content("{\"email\":\"" + email + "\",\"password\":\"WrongPassword1\"}"));
	}

	private ResultActions resend(String email) throws Exception {
		return mockMvc.perform(post("/v1/auth/email/verification/resend").contentType(MediaType.APPLICATION_JSON)
				.content("{\"email\":\"" + email + "\"}"));
	}
}
