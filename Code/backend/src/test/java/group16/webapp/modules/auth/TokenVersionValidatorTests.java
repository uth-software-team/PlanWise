package group16.webapp.modules.auth;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.TokenVersionValidator;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.oauth2.jwt.Jwt;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TokenVersionValidatorTests {

	private final UserRepository users = mock(UserRepository.class);
	private final TokenVersionValidator validator = new TokenVersionValidator(users);

	@Test
	void activeAccountWithMatchingVersionPasses() {
		User user = new User("a@example.com", "$2a$10$hash", "A", null);
		user.changePassword("$2a$10$other"); // token_version 0 -> 1
		when(users.findById(7L)).thenReturn(Optional.of(user));

		assertThat(validator.validate(jwt("7", 1)).hasErrors()).isFalse();
	}

	@Test
	void staleVersionIsRevoked() {
		User user = new User("a@example.com", "$2a$10$hash", "A", null);
		user.changePassword("$2a$10$other"); // token_version 0 -> 1
		when(users.findById(7L)).thenReturn(Optional.of(user));

		assertThat(validator.validate(jwt("7", 0)).hasErrors()).isTrue();
		assertThat(validator.validate(jwt("7", null)).hasErrors()).as("no tv = version 0").isTrue();
	}

	@Test
	void tokenWithoutVersionCountsAsZero() {
		when(users.findById(7L)).thenReturn(Optional.of(activeUser()));
		assertThat(validator.validate(jwt("7", null)).hasErrors()).isFalse();
	}

	@Test
	void nonNumericVersionIsRejected() {
		when(users.findById(7L)).thenReturn(Optional.of(activeUser()));
		Jwt jwt = Jwt.withTokenValue("t").header("alg", "HS256").subject("7").claim("tv", "0")
				.issuedAt(Instant.now()).build();
		assertThat(validator.validate(jwt).hasErrors()).isTrue();
	}

	@Test
	void missingAccountIsRejected() {
		when(users.findById(99L)).thenReturn(Optional.empty());
		assertThat(validator.validate(jwt("99", 0)).hasErrors()).isTrue();
	}

	@Test
	void inactiveAccountIsRejectedEvenWithMatchingVersion() {
		User user = activeUser();
		user.deactivate();
		when(users.findById(7L)).thenReturn(Optional.of(user));

		assertThat(validator.validate(jwt("7", 0)).hasErrors()).isTrue();
		assertThat(validator.validate(jwt("7", null)).hasErrors()).isTrue();
	}

	@ParameterizedTest
	@ValueSource(strings = {"abc", "", " ", "0", "-1", "1.5", "99999999999999999999"})
	void nonPositiveOrNonNumericSubjectIsRejectedWithoutLookup(String subject) {
		assertThat(validator.validate(jwt(subject, 0)).hasErrors()).isTrue();
		verify(users, never()).findById(anyLong());
	}

	@Test
	void missingSubjectIsRejectedWithoutLookup() {
		Jwt jwt = Jwt.withTokenValue("t").header("alg", "HS256").claim("tv", 0).issuedAt(Instant.now()).build();

		assertThat(validator.validate(jwt).hasErrors()).isTrue();
		verify(users, never()).findById(anyLong());
	}

	private static User activeUser() {
		return new User("a@example.com", "$2a$10$hash", "A", null);
	}

	private static Jwt jwt(String subject, Integer tokenVersion) {
		Jwt.Builder builder = Jwt.withTokenValue("t").header("alg", "HS256").subject(subject).issuedAt(Instant.now());
		if (tokenVersion != null) {
			builder.claim("tv", tokenVersion);
		}
		return builder.build();
	}
}
