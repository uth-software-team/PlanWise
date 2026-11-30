package group16.webapp.support;

import com.icegreen.greenmail.util.GreenMail;
import com.icegreen.greenmail.util.ServerSetupTest;
import group16.webapp.common.ratelimit.RateLimiter;
import jakarta.mail.BodyPart;
import jakarta.mail.Message;
import jakarta.mail.Multipart;
import jakarta.mail.internet.MimeMessage;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Spring context whose mail goes to a real SMTP server inside the JVM (GreenMail, dynamic port), so tests read the
 * delivered emails without any Gmail credentials. One GreenMail for every subclass (started once); keep subclasses'
 * configuration identical so the context is reused. Mailboxes and rate-limit counters are cleared before each test.
 * Emails are sent asynchronously after commit, so read them with {@link #awaitEmails(int)}; a test that triggers an
 * email must wait for it, otherwise it may arrive during the next test.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
public abstract class MailIntegrationTest {

	protected static final GreenMail GREEN_MAIL = new GreenMail(ServerSetupTest.SMTP.dynamicPort());

	private static final Pattern RAW_TOKEN = Pattern.compile("token=([A-Za-z0-9_-]{43})");

	static {
		GREEN_MAIL.start();
	}

	@DynamicPropertySource
	static void mailProperties(DynamicPropertyRegistry registry) {
		registry.add("spring.mail.host", () -> "127.0.0.1");
		registry.add("spring.mail.port", () -> GREEN_MAIL.getSmtp().getPort());
	}

	@Autowired
	protected MockMvc mockMvc;

	@Autowired
	private RateLimiter rateLimiter;

	@BeforeEach
	void clearMailAndLimits() throws Exception {
		GREEN_MAIL.purgeEmailFromAllMailboxes();
		rateLimiter.reset();
	}

	/** Waits up to 5 s for {@code count} emails in total and returns all received so far. */
	protected static List<MimeMessage> awaitEmails(int count) {
		assertThat(GREEN_MAIL.waitForIncomingEmail(5_000, count)).as("%d email(s) delivered", count).isTrue();
		return Arrays.asList(GREEN_MAIL.getReceivedMessages());
	}

	/** Gives a sender time to (wrongly) send, then returns everything received. */
	protected static List<MimeMessage> emailsAfterQuietPeriod() throws InterruptedException {
		Thread.sleep(300);
		return Arrays.asList(GREEN_MAIL.getReceivedMessages());
	}

	protected static String recipient(MimeMessage message) throws Exception {
		return message.getRecipients(Message.RecipientType.TO)[0].toString();
	}

	/** The plain-text part, decoded (the HTML part carries the same links). */
	protected static String text(MimeMessage message) throws Exception {
		String text = findText(message.getContent(), "text/plain", message.getContentType());
		assertThat(text).as("text/plain part").isNotNull();
		return text;
	}

	/** The HTML part, decoded. */
	protected static String html(MimeMessage message) throws Exception {
		String html = findText(message.getContent(), "text/html", message.getContentType());
		assertThat(html).as("text/html part").isNotNull();
		return html;
	}

	/** The raw token of the first link in the email. */
	protected static String tokenIn(MimeMessage message) throws Exception {
		Matcher matcher = RAW_TOKEN.matcher(text(message));
		assertThat(matcher.find()).as("link with a token in the email").isTrue();
		return matcher.group(1);
	}

	private static String findText(Object content, String mimeType, String contentType) throws Exception {
		if (content instanceof String string) {
			return contentType.toLowerCase().startsWith(mimeType) ? string : null;
		}
		if (content instanceof Multipart multipart) {
			for (int i = 0; i < multipart.getCount(); i++) {
				BodyPart part = multipart.getBodyPart(i);
				String found = findText(part.getContent(), mimeType, part.getContentType());
				if (found != null) {
					return found;
				}
			}
		}
		return null;
	}
}
