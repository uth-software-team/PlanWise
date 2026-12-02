package group16.webapp.modules.task;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.task.api.ReferenceLink;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.service.TaskContentNormalizer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Pure rules of the WP-5 Group Task content: text normalization, limits in code points, links, OTHER label. */
class TaskContentNormalizerTests {

	private static Map<String, String> errorsOf(Runnable action) {
		try {
			action.run();
		} catch (AppException e) {
			assertThat(e.getErrorCode()).isEqualTo(ErrorCode.INVALID_INPUT);
			@SuppressWarnings("unchecked")
			Map<String, String> data = (Map<String, String>) e.getData();
			return data;
		}
		return Map.of();
	}

	@Test
	void textIsTrimmedAndLineEndingsAreUnified() {
		assertThat(TaskContentNormalizer.normalizeText("  a\r\nb\rc\n ")).isEqualTo("a\nb\nc");
		assertThat(TaskContentNormalizer.normalizeText(null)).isEmpty();
		assertThat(TaskContentNormalizer.normalizeText("   ")).isEmpty();
	}

	@Test
	void theDescriptionLimitCountsCodePointsNotUtf16Units() {
		String atLimit = "😀".repeat(TaskContentNormalizer.DESCRIPTION_MAX); // 10000 UTF-16 units
		TaskContentNormalizer ok = new TaskContentNormalizer("");
		assertThat(ok.description(atLimit, true)).isEqualTo(atLimit);
		ok.throwIfInvalid();

		TaskContentNormalizer tooLong = new TaskContentNormalizer("");
		tooLong.description(atLimit + "x", true);
		assertThatThrownBy(tooLong::throwIfInvalid).isInstanceOf(AppException.class);
	}

	@Test
	void anUnchangedLegacyDescriptionIsNotHeldToTheLimit() {
		TaskContentNormalizer n = new TaskContentNormalizer("");
		n.description("x".repeat(6000), false);
		n.throwIfInvalid();
	}

	@Test
	void theOtherLabelBoundaries() {
		TaskContentNormalizer n = new TaskContentNormalizer("");
		assertThat(n.otherLabel(TaskCategory.OTHER, "  Lab  ", true)).isEqualTo("Lab");
		assertThat(n.otherLabel(TaskCategory.OTHER, "😀".repeat(80), true)).hasSize(160);
		assertThat(n.otherLabel(TaskCategory.STUDY, null, false)).isNull();
		assertThat(n.otherLabel(TaskCategory.STUDY, "   ", false)).isNull();
		assertThat(n.otherLabel(TaskCategory.OTHER, null, false)).as("legacy OTHER without a label").isNull();
		n.throwIfInvalid();

		assertThat(errorsOf(() -> {
			TaskContentNormalizer bad = new TaskContentNormalizer("");
			bad.otherLabel(TaskCategory.OTHER, "😀".repeat(81), true);
			bad.throwIfInvalid();
		})).containsKey("categoryOtherLabel");
		assertThat(errorsOf(() -> {
			TaskContentNormalizer bad = new TaskContentNormalizer("");
			bad.otherLabel(TaskCategory.OTHER, "  ", true);
			bad.throwIfInvalid();
		})).containsKey("categoryOtherLabel");
		assertThat(errorsOf(() -> {
			TaskContentNormalizer bad = new TaskContentNormalizer("");
			bad.otherLabel(TaskCategory.PROJECT, "x", false);
			bad.throwIfInvalid();
		})).containsKey("categoryOtherLabel");
	}

	@Test
	void errorKeysCarryThePrefixOfTheRequest() {
		assertThat(errorsOf(() -> {
			TaskContentNormalizer bad = new TaskContentNormalizer("newTask.");
			bad.otherLabel(TaskCategory.OTHER, null, true);
			bad.links(List.of(new ReferenceLink("nope", null)));
			bad.throwIfInvalid();
		})).containsKeys("newTask.categoryOtherLabel", "newTask.referenceLinks[0].url");
	}

	@Test
	void validLinksAreTrimmedKeepTheirOrderAndDropBlankLabels() {
		TaskContentNormalizer n = new TaskContentNormalizer("");
		List<ReferenceLink> links = n.links(List.of(
				new ReferenceLink("  HTTPS://Example.com/a?b=1#c ", "  Doc "),
				new ReferenceLink("http://localhost:8080/x", "   "),
				new ReferenceLink("https://例え.jp/パス", null)));
		n.throwIfInvalid();

		assertThat(links).containsExactly(
				new ReferenceLink("HTTPS://Example.com/a?b=1#c", "Doc"),
				new ReferenceLink("http://localhost:8080/x", null),
				new ReferenceLink("https://例え.jp/パス", null));
	}

	@ParameterizedTest
	@ValueSource(strings = {"", "   ", "ftp://x.example.com", "javascript:alert(1)", "data:text/html,hi", "//x.example.com",
			"/relative", "example.com", "https://", "https:///path", "https://user@x.example.com",
			"https://user:pw@x.example.com", "https://a b.example.com", "https://x.example.com/\u0000",
			"https://x.example.com/a\tb", "https://exa_mple.com", "https://x.example.com:80a/", "mailto:a@b.c",
			"file:///etc/passwd"})
	void invalidUrlsAreRejectedWithTheRowKey(String url) {
		assertThat(errorsOf(() -> {
			TaskContentNormalizer n = new TaskContentNormalizer("");
			n.links(List.of(new ReferenceLink("https://ok.example.com", null), new ReferenceLink(url, null)));
			n.throwIfInvalid();
		})).containsOnlyKeys("referenceLinks[1].url");
	}

	@Test
	void linkLimits() {
		String url2048 = "https://x.example.com/" + "p".repeat(2048 - "https://x.example.com/".length());
		assertThat(url2048).hasSize(2048);
		TaskContentNormalizer ok = new TaskContentNormalizer("");
		ok.links(List.of(new ReferenceLink(url2048, "l".repeat(120))));
		ok.throwIfInvalid();

		assertThat(errorsOf(() -> {
			TaskContentNormalizer bad = new TaskContentNormalizer("");
			bad.links(List.of(new ReferenceLink(url2048 + "p", null)));
			bad.throwIfInvalid();
		})).containsOnlyKeys("referenceLinks[0].url");
		assertThat(errorsOf(() -> {
			TaskContentNormalizer bad = new TaskContentNormalizer("");
			bad.links(List.of(new ReferenceLink("https://x.example.com", "l".repeat(121))));
			bad.throwIfInvalid();
		})).containsOnlyKeys("referenceLinks[0].label");

		List<ReferenceLink> ten = new ArrayList<>();
		for (int i = 0; i < 10; i++) {
			ten.add(new ReferenceLink("https://x.example.com/" + i, null));
		}
		TaskContentNormalizer tenOk = new TaskContentNormalizer("");
		assertThat(tenOk.links(ten)).hasSize(10);
		tenOk.throwIfInvalid();
		ten.add(new ReferenceLink("https://x.example.com/10", null));
		assertThat(errorsOf(() -> {
			TaskContentNormalizer bad = new TaskContentNormalizer("");
			bad.links(ten);
			bad.throwIfInvalid();
		})).containsKey("referenceLinks");
	}

	@Test
	void aNullListIsEmpty() {
		assertThat(new TaskContentNormalizer("").links(null)).isEmpty();
	}
}
