package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.modules.ai.dto.TaskDraftResponse;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.json.JsonMapper;

/**
 * AI-02 contract (PR-A): absent draft fields are left out of the JSON, and estimatedDurationMinutes /
 * estimatedDurationGuessed are present together or absent together. Serialized with the application's JsonMapper.
 */
@SpringBootTest
@ActiveProfiles("test")
class TaskDraftResponseTests {

	private static final Instant DEADLINE = Instant.parse("2026-12-03T17:00:00Z");

	@Autowired
	JsonMapper jsonMapper;

	@Test
	void statedDurationIsSerializedWithFlagFalse() {
		TaskDraftResponse draft = new TaskDraftResponse("Ôn thi Cơ sở dữ liệu", DEADLINE, "HIGH", "STUDY", 180, false);

		assertThat(jsonMapper.writeValueAsString(draft)).isEqualTo(
				"{\"title\":\"Ôn thi Cơ sở dữ liệu\",\"deadline\":\"2026-12-03T17:00:00Z\",\"priority\":\"HIGH\","
						+ "\"category\":\"STUDY\",\"estimatedDurationMinutes\":180,\"estimatedDurationGuessed\":false}");
	}

	@Test
	void estimatedDurationIsSerializedWithFlagTrue() {
		TaskDraftResponse draft = new TaskDraftResponse("Viết báo cáo", null, null, null, 90, true);

		assertThat(jsonMapper.writeValueAsString(draft))
				.isEqualTo("{\"title\":\"Viết báo cáo\",\"estimatedDurationMinutes\":90,\"estimatedDurationGuessed\":true}");
	}

	@Test
	void absentDurationAndFlagAndOtherFieldsAreLeftOut() {
		assertThat(jsonMapper.writeValueAsString(new TaskDraftResponse("Viết báo cáo", null, null, null, null, null)))
				.isEqualTo("{\"title\":\"Viết báo cáo\"}");
		assertThat(jsonMapper.writeValueAsString(new TaskDraftResponse(null, null, null, null, null, null)))
				.isEqualTo("{}");
	}

	@Test
	void durationWithoutFlagIsRejected() {
		assertThatThrownBy(() -> new TaskDraftResponse("Viết báo cáo", null, null, null, 90, null))
				.isInstanceOf(IllegalArgumentException.class);
	}

	@Test
	void flagWithoutDurationIsRejected() {
		assertThatThrownBy(() -> new TaskDraftResponse("Viết báo cáo", null, null, null, null, true))
				.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> new TaskDraftResponse("Viết báo cáo", null, null, null, null, false))
				.isInstanceOf(IllegalArgumentException.class);
	}
}
