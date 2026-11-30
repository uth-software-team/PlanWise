package group16.webapp.modules.auth;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.TokenVersionValidator;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TokenVersionValidatorTests {

	private final UserRepository users = mock(UserRepository.class);
	private final TokenVersionValidator validator = new TokenVersionValidator(users);

	@Test
	void matchingVersionPassesAndOlderVersionIsRevoked() {
		User user = new User("a@example.com", "$2a$10$hash", "A", null);
		user.changePassword("$2a$10$other"); // token_version 0 -> 1
		when(users.findById(7L)).thenReturn(Optional.of(user));

		assertThat(validator.validate(jwt("7", 1)).hasErrors()).isFalse();
		assertThat(validator.validate(jwt("7", 0)).hasErrors()).isTrue();
		assertThat(validator.validate(jwt("7", null)).hasErrors()).as("no tv = version 0").isTrue();
	}

	@Test
	void tokenWithoutVersionCountsAsZero() {
		when(users.findById(7L)).thenReturn(Optional.of(new User("a@example.com", "$2a$10$hash", "A", null)));
		assertThat(validator.validate(jwt("7", null)).hasErrors()).isFalse();
	}

	@Test
	void nonNumericVersionIsRejected() {
		when(users.findById(7L)).thenReturn(Optional.of(new User("a@example.com", "$2a$10$hash", "A", null)));
		Jwt jwt = Jwt.withTokenValue("t").header("alg", "HS256").subject("7").claim("tv", "0")
				.issuedAt(Instant.now()).build();
		assertThat(validator.validate(jwt).hasErrors()).isTrue();
	}

	@Test
	void unknownOrNonNumericSubjectIsLeftToTheServices() {
		when(users.findById(99L)).thenReturn(Optional.empty());
		assertThat(validator.validate(jwt("99", 3)).hasErrors()).isFalse();
		assertThat(validator.validate(jwt("abc", 3)).hasErrors()).isFalse();
	}

	private static Jwt jwt(String subject, Integer tokenVersion) {
		Jwt.Builder builder = Jwt.withTokenValue("t").header("alg", "HS256").subject(subject).issuedAt(Instant.now());
		if (tokenVersion != null) {
			builder.claim("tv", tokenVersion);
		}
		return builder.build();
	}
}
