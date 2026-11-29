package group16.webapp.db;

import group16.webapp.support.PostgresContainerTest;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

import javax.sql.DataSource;
import java.sql.Timestamp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V14 (users.email_verified_at backfill + token_version) and V15 (email_verification_tokens), TV1 2026-11-30.
 * Runs the application migrations in a throwaway schema, so the shared test schema is untouched.
 */
class EmailVerificationMigrationPgTests extends PostgresContainerTest {

	private static final String SCHEMA = "v14_email";

	@Autowired
	private DataSource dataSource;

	@Autowired
	private JdbcTemplate jdbc;

	@AfterEach
	void dropSchema() {
		jdbc.execute("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE");
	}

	@Test
	void existingAccountsAreBackfilledAsVerifiedAndStartAtTokenVersionZero() {
		flyway("13").migrate();
		jdbc.update("INSERT INTO " + SCHEMA + ".users (email, password_hash, full_name, created_at) "
				+ "VALUES ('old@example.com', 'h', 'Old', TIMESTAMP WITH TIME ZONE '2026-11-20 08:00:00+00')");

		flyway(null).migrate();

		Timestamp verifiedAt = jdbc.queryForObject("SELECT email_verified_at FROM " + SCHEMA
				+ ".users WHERE email = 'old@example.com'", Timestamp.class);
		Timestamp createdAt = jdbc.queryForObject("SELECT created_at FROM " + SCHEMA
				+ ".users WHERE email = 'old@example.com'", Timestamp.class);
		assertThat(verifiedAt).isEqualTo(createdAt);
		assertThat(jdbc.queryForObject("SELECT token_version FROM " + SCHEMA + ".users", Integer.class)).isZero();

		// New accounts after V14 start unverified.
		jdbc.update("INSERT INTO " + SCHEMA + ".users (email, password_hash, full_name) VALUES ('new@example.com', 'h', 'New')");
		assertThat(jdbc.queryForObject("SELECT email_verified_at FROM " + SCHEMA
				+ ".users WHERE email = 'new@example.com'", Timestamp.class)).isNull();
		assertThatThrownBy(() -> jdbc.update("UPDATE " + SCHEMA + ".users SET token_version = -1"))
				.isInstanceOf(DataIntegrityViolationException.class)
				.hasMessageContaining("ck_users_token_version_non_negative");
	}

	@Test
	void verificationTokensHaveUniqueHashForeignKeyAndExpiryCheck() {
		flyway(null).migrate();
		long userId = jdbc.queryForObject("INSERT INTO " + SCHEMA + ".users (email, password_hash, full_name) "
				+ "VALUES ('a@example.com', 'h', 'A') RETURNING id", Long.class);
		String insert = "INSERT INTO " + SCHEMA + ".email_verification_tokens (user_id, token_hash, created_at, expires_at) "
				+ "VALUES (?, ?, now(), now() + ?::interval)";
		jdbc.update(insert, userId, "a".repeat(64), "1 day");

		assertThatThrownBy(() -> jdbc.update(insert, userId, "a".repeat(64), "1 day"))
				.isInstanceOf(DataIntegrityViolationException.class)
				.hasMessageContaining("uk_email_verification_tokens_token_hash");
		assertThatThrownBy(() -> jdbc.update(insert, userId + 999, "b".repeat(64), "1 day"))
				.isInstanceOf(DataIntegrityViolationException.class)
				.hasMessageContaining("fk_email_verification_tokens_user");
		assertThatThrownBy(() -> jdbc.update(insert, userId, "c".repeat(64), "-1 minute"))
				.isInstanceOf(DataIntegrityViolationException.class)
				.hasMessageContaining("ck_email_verification_tokens_expiry");
	}

	private Flyway flyway(String target) {
		var config = Flyway.configure()
				.dataSource(dataSource)
				.schemas(SCHEMA)
				.createSchemas(true)
				.locations("classpath:db/migration");
		if (target != null) {
			config.target(target);
		}
		return config.load();
	}
}
