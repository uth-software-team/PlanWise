package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.AiNotConfiguredException;
import group16.webapp.modules.ai.client.TaskDraftJsonSchema;
import group16.webapp.modules.ai.client.UnconfiguredAiClient;
import group16.webapp.modules.ai.config.AiClientConfig;
import group16.webapp.modules.ai.config.AiProperties;
import java.io.IOException;
import java.lang.reflect.Modifier;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.time.Duration;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

/** AI-01: Gemini not configured (no or blank GEMINI_API_KEY) fails every call and never sends HTTP. */
class UnconfiguredAiClientTests {

	private HttpServer server;
	private final AtomicInteger requests = new AtomicInteger();

	@BeforeEach
	void startServer() throws IOException {
		server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
		server.createContext("/", exchange -> {
			requests.incrementAndGet();
			exchange.sendResponseHeaders(500, -1);
			exchange.close();
		});
		server.start();
	}

	@AfterEach
	void stopServer() {
		server.stop(0);
	}

	@Test
	void u1EveryCallFailsWithAiUnavailable() {
		AiClient client = new UnconfiguredAiClient();

		assertThatThrownBy(() -> client.generateJson("Ôn tập chương 3", TaskDraftJsonSchema.SCHEMA))
				.isInstanceOf(AiNotConfiguredException.class)
				.isInstanceOfSatisfying(AppException.class,
						ex -> assertThat(ex.getErrorCode()).isEqualTo(ErrorCode.AI_UNAVAILABLE));
	}

	@Test
	void u2HoldsNoHttpClientOrOtherState() {
		assertThat(Arrays.stream(UnconfiguredAiClient.class.getDeclaredFields())
				.filter(field -> !Modifier.isStatic(field.getModifiers())))
				.isEmpty();
	}

	/** Missing, empty or whitespace-only key: the configured base URL (a loopback server here) is never contacted. */
	@ParameterizedTest
	@NullSource
	@ValueSource(strings = {"", "   ", "\t\n"})
	void u3NoKeySendsNoRequestEvenWithAReachableBaseUrl(String apiKey) {
		String baseUrl = "http://" + server.getAddress().getHostString() + ":" + server.getAddress().getPort();
		AiClient client = AiClientConfig.createClient(new AiProperties(Duration.ofMillis(300),
				new AiProperties.Gemini(apiKey, "gemini-3.5-flash-lite", baseUrl)));

		assertThat(client).isInstanceOf(UnconfiguredAiClient.class);
		assertThatThrownBy(() -> client.generateJson("Ôn tập chương 3", TaskDraftJsonSchema.SCHEMA))
				.isInstanceOf(AiNotConfiguredException.class);
		assertThat(requests).hasValue(0);
	}
}
