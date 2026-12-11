package group16.webapp.modules.auth;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Audit PM-01 (TV1 2026-12-12): behind a reverse proxy the per-IP auth limits must count each client, not the proxy.
 * Runs on a real Tomcat (MockMvc skips the RemoteIpValve). The test client connects from 127.0.0.1, a trusted
 * internal proxy by default, so its {@code X-Forwarded-For} names the client; without the header the socket
 * address is used as before.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
@TestPropertySource(properties = {
		"app.auth.rate-limit.login-per-ip=2",
		"app.auth.rate-limit.login-per-email=100"
})
class AuthClientIpTests {

	private static final String BODY = "{\"email\":\"nobody@example.com\",\"password\":\"Password123@\"}";

	private final HttpClient http = HttpClient.newHttpClient();

	@LocalServerPort
	private int port;

	@Test
	void loginLimitCountsEachForwardedClientSeparately() throws Exception {
		assertThat(login("203.0.113.1")).isEqualTo(401);
		assertThat(login("203.0.113.1")).isEqualTo(401);
		assertThat(login("203.0.113.1")).isEqualTo(429);
		// Another client behind the same proxy has its own counter.
		assertThat(login("203.0.113.2")).isEqualTo(401);
		// The rightmost untrusted address counts; a value the client put in front is ignored.
		assertThat(login("198.51.100.7, 203.0.113.1")).isEqualTo(429);
	}

	@Test
	void withoutTheHeaderTheSocketAddressIsCounted() throws Exception {
		assertThat(login(null)).isEqualTo(401);
		assertThat(login(null)).isEqualTo(401);
		assertThat(login(null)).isEqualTo(429);
	}

	private int login(String forwardedFor) throws IOException, InterruptedException {
		HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/auth/login"))
				.header("Content-Type", "application/json")
				.POST(HttpRequest.BodyPublishers.ofString(BODY));
		if (forwardedFor != null) {
			request.header("X-Forwarded-For", forwardedFor);
		}
		return http.send(request.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
	}
}
