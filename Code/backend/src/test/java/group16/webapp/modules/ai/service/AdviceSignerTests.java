package group16.webapp.modules.ai.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;

/** ADVICE signatures: bound to caller, text, kind and issue time; 24 h expiry; constant-time compare. */
class AdviceSignerTests {

	private static final String SECRET = "test-only-jwt-secret-not-for-production-use-0123456789";
	private static final Instant ISSUED = Instant.parse("2026-12-03T01:00:00.123Z");
	private static final String TEXT = "1. Lập dàn ý\n2. Làm slide 😀\n3. Tập nói";

	private final AdviceSigner signer = new AdviceSigner(SECRET);

	@Test
	void validSignatureVerifiesForTheSameCallerTextAndTime() {
		String signature = signer.sign(7L, ISSUED, TEXT);
		assertThat(signature).startsWith("v1.");
		assertThat(signer.verify(7L, ISSUED, TEXT, signature, ISSUED.plusSeconds(60))).isTrue();
	}

	@Test
	void anyChangedFieldIsRejected() {
		String signature = signer.sign(7L, ISSUED, TEXT);
		Instant now = ISSUED.plusSeconds(60);
		assertThat(signer.verify(7L, ISSUED, TEXT + " ", signature, now)).as("text").isFalse();
		assertThat(signer.verify(7L, ISSUED, TEXT.replace('2', '3'), signature, now)).as("one char").isFalse();
		assertThat(signer.verify(8L, ISSUED, TEXT, signature, now)).as("other account").isFalse();
		assertThat(signer.verify(7L, ISSUED.plusMillis(1), TEXT, signature, now)).as("issue time").isFalse();
		assertThat(signer.verify(7L, ISSUED, TEXT, signature.substring(0, signature.length() - 1) + "A", now))
				.as("signature byte").isFalse();
	}

	@Test
	void expiresAfter24HoursAndRejectsFutureIssueTimes() {
		String signature = signer.sign(7L, ISSUED, TEXT);
		assertThat(signer.verify(7L, ISSUED, TEXT, signature, ISSUED.plus(Duration.ofHours(24)))).isTrue();
		assertThat(signer.verify(7L, ISSUED, TEXT, signature, ISSUED.plus(Duration.ofHours(24)).plusMillis(1)))
				.isFalse();
		assertThat(signer.verify(7L, ISSUED, TEXT, signature, ISSUED.minusMillis(1))).isFalse();
	}

	@Test
	void malformedOrMissingSignaturesAreRejectedWithoutExceptions() {
		Instant now = ISSUED.plusSeconds(1);
		for (String bad : new String[] {"", "v1.", "v2." + "A".repeat(43), "v1.%%%not-base64%%%", "v1.AAAA",
				"A".repeat(46)}) {
			assertThat(signer.verify(7L, ISSUED, TEXT, bad, now)).as(bad).isFalse();
		}
		assertThat(signer.verify(7L, ISSUED, TEXT, null, now)).isFalse();
		assertThat(signer.verify(7L, null, TEXT, signer.sign(7L, ISSUED, TEXT), now)).isFalse();
		assertThat(signer.verify(7L, ISSUED, null, signer.sign(7L, ISSUED, TEXT), now)).isFalse();
	}

	@Test
	void signaturesOfAnotherSecretOrMadeWithTheRawJwtKeyAreRejected() throws Exception {
		AdviceSigner other = new AdviceSigner(SECRET + "-other");
		Instant now = ISSUED.plusSeconds(1);
		assertThat(signer.verify(7L, ISSUED, TEXT, other.sign(7L, ISSUED, TEXT), now)).isFalse();

		// The advice key is derived: a MAC made directly with the JWT secret is not accepted.
		Mac mac = Mac.getInstance("HmacSHA256");
		mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
		String payload = "advice-v1|7|ADVICE|" + ISSUED.toEpochMilli() + "|" + AiCallAuditor.sha256Hex(TEXT);
		String raw = "v1." + Base64.getUrlEncoder().withoutPadding()
				.encodeToString(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
		assertThat(signer.verify(7L, ISSUED, TEXT, raw, now)).isFalse();
	}

	@Test
	void blankOrShortSecretsFailAtStartup() {
		assertThatThrownBy(() -> new AdviceSigner("")).isInstanceOf(IllegalStateException.class);
		assertThatThrownBy(() -> new AdviceSigner(null)).isInstanceOf(IllegalStateException.class);
		assertThatThrownBy(() -> new AdviceSigner("short-secret")).isInstanceOf(IllegalStateException.class)
				.hasMessageNotContaining("short-secret");
	}

	@Test
	void issueTimeIsMillisecondPrecision() {
		assertThat(AdviceSigner.issueTime(Instant.parse("2026-12-03T01:00:00.123456789Z")))
				.isEqualTo(Instant.parse("2026-12-03T01:00:00.123Z"));
	}
}
