package group16.webapp.modules.ai.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import group16.webapp.modules.ai.client.AiResponse;
import group16.webapp.modules.ai.dto.AssistantChatResponse;
import group16.webapp.modules.ai.dto.AssistantContext;
import group16.webapp.modules.ai.dto.AssistantMessageKind;
import group16.webapp.modules.ai.dto.AssistantTopic;
import group16.webapp.modules.ai.dto.PartOfDay;
import group16.webapp.modules.ai.entity.AiRequestLog;
import group16.webapp.modules.ai.repository.AiRequestLogRepository;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.groupevent.api.InviteeStatus;
import group16.webapp.modules.schedule.api.ProposalStatus;
import group16.webapp.modules.schedule.api.SessionStatus;
import group16.webapp.modules.schedule.domain.ScheduleProposal;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.entity.TaskEntity;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The three approved acceptance conversations of phase 1 and their variants, end to end through the real modules on
 * H2 with a scripted {@link group16.webapp.modules.ai.client.AiClient} and a fixed clock (Thursday 2026-12-03 08:00,
 * Asia/Ho_Chi_Minh). DATA answers are compared exactly; every prompt is captured to prove that no database-derived
 * private value reaches the AI.
 */
class AssistantConversationTests extends AssistantTestSupport {

	@Autowired
	AiRequestLogRepository logRepository;

	private User caller;
	private User other;
	private TaskEntity javaTask;
	private TaskEntity otherTask;

	@BeforeEach
	void seedWorld() {
		caller = user("caller", "Asia/Ho_Chi_Minh");
		other = user("other", "Asia/Ho_Chi_Minh");
		User leader = user("leader", "Asia/Ho_Chi_Minh");
		TeamGroup group = group(leader);
		member(group, caller, GroupRole.MEMBER);
		TeamGroup leftGroup = group(leader);
		GroupMember leftMembership = member(leftGroup, caller, GroupRole.MEMBER);

		// Availability: Thursday (4) and Friday (5), 07:00-11:00 and 18:00-23:00.
		for (int day : new int[] {4, 5}) {
			rule(caller, day, "07:00", "11:00");
			rule(caller, day, "18:00", "23:00");
		}

		javaTask = task(caller, null, "Nộp bài Java ZQX-TASK-1001", TaskPriority.HIGH, at(TODAY, "23:59"), 120);
		task(caller, null, "Đọc chương 3 ZQX-TASK-1002", TaskPriority.MEDIUM, at(TODAY, "17:00"), 60);
		TaskEntity report = task(caller, null, "Báo cáo ZQX-TASK-7341", TaskPriority.LOW, at(TODAY.plusDays(7), "17:00"),
				60);
		task(caller, null, "Việc ngày mai ZQX-TASK-1003", TaskPriority.URGENT, at(TOMORROW, "10:00"), 30);
		otherTask = task(other, null, "Việc người khác ZQX-OTHER-1", TaskPriority.URGENT, at(TODAY, "12:00"), 30);
		TaskEntity pendingGroupTask = task(leader, group.getId(), "Việc nhóm chờ ZQX-GTP-1", TaskPriority.URGENT,
				at(TODAY, "15:00"), 30);
		assignment(pendingGroupTask, caller, leader, false);
		TaskEntity leftGroupTask = task(leader, leftGroup.getId(), "Việc nhóm đã rời ZQX-GTL-1", TaskPriority.URGENT,
				at(TODAY, "16:00"), 30);
		assignment(leftGroupTask, caller, leader, true);
		leave(leftMembership);

		fixedOnce(caller, "Học Toán ZQX-EVT-5512", at(TODAY, "09:00"), at(TODAY, "11:00"));
		fixedOnce(caller, "Khám răng ZQX-EVT-5513", at(TOMORROW, "08:00"), at(TOMORROW, "09:30"));
		fixedOnce(other, "Lịch người khác ZQX-OTHER-2", at(TODAY, "12:00"), at(TODAY, "13:00"));

		groupEvent(group, leader, caller, "Họp nhóm ZQX-GEV-9083", at(TODAY, "16:00"), at(TODAY, "17:00"),
				InviteeStatus.ACCEPTED);
		groupEvent(group, leader, caller, "Sự kiện chờ ZQX-GEV-9084", at(TODAY, "18:00"), at(TODAY, "19:00"),
				InviteeStatus.PENDING);
		groupEvent(group, leader, caller, "Họp tối mai ZQX-GEV-9085", at(TOMORROW, "19:00"), at(TOMORROW, "20:00"),
				InviteeStatus.ACCEPTED);
		groupEvent(group, leader, caller, "Chờ tối mai ZQX-GEV-9086", at(TOMORROW, "18:00"), at(TOMORROW, "19:00"),
				InviteeStatus.PENDING);

		ScheduleProposal confirmed = proposal(caller, ProposalStatus.CONFIRMED);
		session(confirmed, report, at(TODAY, "14:00"), at(TODAY, "15:00"), SessionStatus.CONFIRMED);
		session(confirmed, report, at(TOMORROW, "21:30"), at(TOMORROW, "22:00"), SessionStatus.CONFIRMED);
		ScheduleProposal draft = proposal(caller, ProposalStatus.PROPOSED);
		session(draft, javaTask, at(TODAY, "19:00"), at(TODAY, "20:00"), SessionStatus.PROPOSED);
	}

	/** Scripts the provider's answers in order and returns the captor of the prompts it received. */
	private ArgumentCaptor<String> script(String... answers) {
		AiResponse first = new AiResponse(answers[0], 11);
		AiResponse[] rest = new AiResponse[answers.length - 1];
		for (int i = 1; i < answers.length; i++) {
			rest[i - 1] = new AiResponse(answers[i], 11);
		}
		when(aiClient.generateJson(anyString(), any())).thenReturn(first, rest);
		return ArgumentCaptor.forClass(String.class);
	}

	private List<String> prompts(ArgumentCaptor<String> captor, int calls) {
		verify(aiClient, times(calls)).generateJson(captor.capture(), any());
		return captor.getAllValues();
	}

	private static JsonNode conversationOf(String prompt) {
		int start = prompt.indexOf("<<<CONVERSATION_");
		int from = prompt.indexOf(">>>\n", start) + 4;
		int to = prompt.indexOf("\n<<<END_CONVERSATION_", from);
		return JsonMapper.builder().build().readTree(prompt.substring(from, to));
	}

	private Map<String, Integer> writeTableCounts() {
		return Map.of(
				"tasks", jdbc.queryForObject("SELECT count(*) FROM tasks", Integer.class),
				"schedule_sessions", jdbc.queryForObject("SELECT count(*) FROM schedule_sessions", Integer.class),
				"schedule_proposals", jdbc.queryForObject("SELECT count(*) FROM schedule_proposals", Integer.class),
				"fixed_events", jdbc.queryForObject("SELECT count(*) FROM fixed_events", Integer.class),
				"availability_rules", jdbc.queryForObject("SELECT count(*) FROM availability_rules", Integer.class),
				"task_assignments", jdbc.queryForObject("SELECT count(*) FROM task_assignments", Integer.class));
	}

	// ---------- conversation 1 ----------

	@Test
	void conversation1TodayThenPriorityRelatesToTheTasksJustListed() {
		Map<String, Integer> before = writeTableCounts();
		ArgumentCaptor<String> captor = script("{\"intent\":\"LIST_TODAY\",\"date\":\"2026-12-03\"}",
				"{\"intent\":\"PRIORITIZE\"}");
		AssistantService service = service(NOW);
		Conversation chat = new Conversation();

		AssistantChatResponse today = service.chat(caller.getId(), chat.ask("Hôm nay mình có gì?"));
		assertThat(today.kind()).isEqualTo(AssistantMessageKind.DATA);
		assertThat(today.signature()).isNull();
		assertThat(today.reply()).isEqualTo("""
				Hôm nay (Thứ Năm 03/12):
				Lịch đã xác nhận:
				• 09:00–11:00 · Học Toán ZQX-EVT-5512 (sự kiện cố định)
				• 14:00–15:00 · Báo cáo ZQX-TASK-7341 (phiên làm việc)
				• 16:00–17:00 · Họp nhóm ZQX-GEV-9083 (sự kiện nhóm)
				Việc đến hạn hôm nay:
				• Đọc chương 3 ZQX-TASK-1002 · hạn 17:00 hôm nay · ưu tiên Trung bình
				• Nộp bài Java ZQX-TASK-1001 · hạn 23:59 hôm nay · ưu tiên Cao
				Bạn còn 1 phiên đề xuất chưa xác nhận.""");
		assertThat(today.data().topic()).isEqualTo(AssistantTopic.TODAY);
		assertThat(today.context().taskIds()).hasSize(2);
		chat.answer(today);

		AssistantChatResponse priority = service.chat(caller.getId(), chat.ask("Việc nào nên làm trước, vì sao?"));
		assertThat(priority.kind()).isEqualTo(AssistantMessageKind.DATA);
		assertThat(priority.reply()).isEqualTo("""
				Thứ tự nên làm:
				1. Nộp bài Java ZQX-TASK-1001 — ưu tiên Cao, hạn 23:59 hôm nay, cần khoảng 2 giờ
				2. Đọc chương 3 ZQX-TASK-1002 — ưu tiên Trung bình, hạn 17:00 hôm nay, cần khoảng 1 giờ
				""" + AssistantReplies.RANKING_REASON);

		List<String> prompts = prompts(captor, 2);
		JsonNode second = conversationOf(prompts.get(1));
		assertThat(second.get(1).get("role").stringValue()).isEqualTo("assistant_data");
		assertThat(second.get(1).get("topic").stringValue()).isEqualTo("TODAY");
		assertThat(second.get(1).has("text")).isFalse();
		assertNoPrivateData(prompts);
		assertThat(writeTableCounts()).isEqualTo(before);
		assertThat(logRepository.findAll()).hasSize(2).allSatisfy(row -> {
			assertThat(row.getRequestType()).isEqualTo(AiRequestLog.ASSISTANT_CHAT);
			assertThat(row.isSuccess()).isTrue();
			assertThat(row.getUserId()).isEqualTo(caller.getId());
		});
	}

	@Test
	void conversation1WithoutTasksDueTodaySaysSoAndRanksAllOpenTasksBeforeTakingFive() {
		User fresh = user("fresh", "Asia/Ho_Chi_Minh");
		// Created first (smaller ids, earlier createdAt) but ranked last by priority.
		task(fresh, null, "Thấp A", TaskPriority.LOW, at(TODAY.plusDays(2), "10:00"), 30);
		task(fresh, null, "Thấp B", TaskPriority.LOW, at(TODAY.plusDays(1), "10:00"), 30);
		task(fresh, null, "Cao muộn", TaskPriority.HIGH, at(TODAY.plusDays(5), "10:00"), 30);
		task(fresh, null, "Khẩn", TaskPriority.URGENT, at(TODAY.plusDays(6), "10:00"), 30);
		task(fresh, null, "Cao sớm", TaskPriority.HIGH, at(TODAY.plusDays(2), "10:00"), 30);
		task(fresh, null, "Trung bình", TaskPriority.MEDIUM, at(TODAY.plusDays(1), "10:00"), 45);
		task(fresh, null, "Cao không hạn", TaskPriority.HIGH, null, 30);
		script("{\"intent\":\"LIST_TODAY\"}", "{\"intent\":\"PRIORITIZE\"}");
		AssistantService service = service(NOW);
		Conversation chat = new Conversation();

		AssistantChatResponse today = service.chat(fresh.getId(), chat.ask("Hôm nay mình có gì?"));
		assertThat(today.reply()).isEqualTo("""
				Hôm nay (Thứ Năm 03/12):
				Lịch đã xác nhận: không có.
				Việc đến hạn hôm nay: không có.""");
		assertThat(today.context().taskIds()).isEmpty();
		chat.answer(today);

		AssistantChatResponse priority = service.chat(fresh.getId(), chat.ask("Việc nào nên làm trước?"));
		assertThat(priority.reply()).isEqualTo("""
				Hôm nay (Thứ Năm 03/12) bạn không có việc đến hạn, nên mình gợi ý từ các việc đang mở:
				Thứ tự nên làm:
				1. Khẩn — ưu tiên Khẩn cấp, hạn 10:00 09/12, cần khoảng 30 phút
				2. Cao sớm — ưu tiên Cao, hạn 10:00 05/12, cần khoảng 30 phút
				3. Cao muộn — ưu tiên Cao, hạn 10:00 08/12, cần khoảng 30 phút
				4. Cao không hạn — ưu tiên Cao, không có hạn, cần khoảng 30 phút
				5. Trung bình — ưu tiên Trung bình, hạn 10:00 ngày mai, cần khoảng 45 phút
				Còn 2 việc khác xếp sau.
				""" + AssistantReplies.RANKING_REASON);
		assertThat(priority.reply()).doesNotContain("Thấp A", "Thấp B");
	}

	@Test
	void forgedContextTaskIdsAreIntersectedWithTheCallersEligibleTasks() {
		script("{\"intent\":\"PRIORITIZE\"}");
		AssistantContext forged = new AssistantContext(AssistantTopic.TODAY, TODAY, null, null,
				List.of(otherTask.getId(), javaTask.getId()));
		Conversation chat = new Conversation();
		chat.context = forged;

		AssistantChatResponse priority = service(NOW).chat(caller.getId(), chat.ask("Việc nào nên làm trước?"));
		assertThat(priority.reply()).startsWith("Thứ tự nên làm:\n1. Nộp bài Java ZQX-TASK-1001")
				.doesNotContain("ZQX-OTHER", "\n2. ");
		assertThat(priority.context().taskIds()).containsExactly(javaTask.getId());

		// Only ids of other accounts: say so and fall back to the caller's own open tasks.
		script("{\"intent\":\"PRIORITIZE\"}");
		chat.context = new AssistantContext(AssistantTopic.TODAY, TODAY, null, null, List.of(otherTask.getId()));
		AssistantChatResponse fallback = service(NOW).chat(caller.getId(), chat.ask("Việc nào nên làm trước?"));
		assertThat(fallback.reply())
				.startsWith("Các việc vừa nêu không còn việc nào đang mở, nên mình gợi ý từ các việc đang mở:")
				.doesNotContain("ZQX-OTHER", "ZQX-GTP", "ZQX-GTL");
	}

	// ---------- conversation 2 ----------

	@Test
	void conversation2EveningThenMorningKeepsTomorrowAnd45Minutes() {
		ArgumentCaptor<String> captor = script(
				"{\"intent\":\"FIND_FREE_TIME\",\"date\":\"2026-12-04\",\"partOfDay\":\"EVENING\",\"durationMinutes\":45}",
				// The follow-up answer leaves date and duration out: the backend keeps them from the context.
				"{\"intent\":\"FIND_FREE_TIME\",\"partOfDay\":\"MORNING\"}");
		AssistantService service = service(NOW);
		Conversation chat = new Conversation();

		AssistantChatResponse evening = service.chat(caller.getId(), chat.ask("Tối mai mình rảnh 45 phút lúc nào?"));
		assertThat(evening.reply()).isEqualTo("""
				Buổi tối ngày mai (Thứ Sáu 04/12) bạn rảnh đủ 45 phút vào:
				• 18:00–19:00
				• 20:00–21:30
				• 22:00–23:00
				""" + AssistantReplies.FREE_TIME_SOURCE);
		assertThat(evening.data().date()).isEqualTo(TOMORROW);
		assertThat(evening.data().partOfDay()).isEqualTo(PartOfDay.EVENING);
		assertThat(evening.data().durationMinutes()).isEqualTo(45);
		chat.answer(evening);

		AssistantChatResponse morning = service.chat(caller.getId(), chat.ask("Còn buổi sáng?"));
		assertThat(morning.reply()).isEqualTo("""
				Buổi sáng ngày mai (Thứ Sáu 04/12) bạn rảnh đủ 45 phút vào:
				• 07:00–08:00
				• 09:30–11:00
				""" + AssistantReplies.FREE_TIME_SOURCE);
		assertThat(morning.context()).isEqualTo(
				new AssistantContext(AssistantTopic.FREE_TIME, TOMORROW, PartOfDay.MORNING, 45, null));

		List<String> prompts = prompts(captor, 2);
		assertThat(prompts.get(1)).contains("Previous context from the backend (may be empty): "
				+ "{\"topic\":\"FREE_TIME\",\"date\":\"2026-12-04\",\"partOfDay\":\"EVENING\",\"durationMinutes\":45}");
		JsonNode second = conversationOf(prompts.get(1));
		assertThat(second.get(1).get("role").stringValue()).isEqualTo("assistant_data");
		assertThat(second.get(1).get("durationMinutes").intValue()).isEqualTo(45);
		assertNoPrivateData(prompts);
	}

	@Test
	void freeTimeWithoutAPartSearchesAllDeclaredHoursOfThatDay() {
		script("{\"intent\":\"FIND_FREE_TIME\",\"date\":\"2026-12-04\",\"durationMinutes\":45}");
		AssistantChatResponse day = service(NOW).chat(caller.getId(),
				new Conversation().ask("Mai mình rảnh 45 phút lúc nào?"));
		assertThat(day.reply()).isEqualTo("""
				Ngày mai (Thứ Sáu 04/12) bạn rảnh đủ 45 phút vào:
				• 07:00–08:00
				• 09:30–11:00
				• 18:00–19:00
				• 20:00–21:30
				• 22:00–23:00
				""" + AssistantReplies.FREE_TIME_SOURCE);
		assertThat(day.data().partOfDay()).isNull();
	}

	@Test
	void freeTimeTodayStartsAtTheCurrentTime() {
		// 10:00: the morning rule (07-11) is covered by "Học Toán" until 11:00; PROPOSED sessions and pending group
		// events never block time.
		script("{\"intent\":\"FIND_FREE_TIME\",\"date\":\"2026-12-03\"}");
		AssistantChatResponse today = service(at(TODAY, "10:00")).chat(caller.getId(),
				new Conversation().ask("Hôm nay mình còn rảnh lúc nào?"));
		assertThat(today.reply()).isEqualTo("""
				Hôm nay (Thứ Năm 03/12) bạn rảnh vào:
				• 18:00–23:00
				""" + AssistantReplies.FREE_TIME_SOURCE);

		script("{\"intent\":\"FIND_FREE_TIME\",\"date\":\"2026-12-03\",\"partOfDay\":\"EVENING\",\"durationMinutes\":30}");
		AssistantChatResponse late = service(at(TODAY, "22:40")).chat(caller.getId(),
				new Conversation().ask("Tối nay còn 30 phút rảnh không?"));
		assertThat(late.reply()).isEqualTo("Theo giờ rảnh bạn đã khai báo, buổi tối hôm nay (Thứ Năm 03/12) bạn không "
				+ "có khung nào đủ 30 phút.\n" + AssistantReplies.FREE_TIME_SOURCE);

		script("{\"intent\":\"FIND_FREE_TIME\",\"date\":\"2026-12-03\",\"partOfDay\":\"EVENING\"}");
		AssistantChatResponse over = service(at(TODAY, "23:30")).chat(caller.getId(),
				new Conversation().ask("Tối nay rảnh không?"));
		assertThat(over.reply()).isEqualTo("Buổi tối hôm nay (Thứ Năm 03/12) đã qua, mình không còn khung giờ nào để gợi ý.");
	}

	@Test
	void freeTimeWithoutDeclaredHoursSaysWhatIsMissing() {
		User noRules = user("norules", "Asia/Ho_Chi_Minh");
		script("{\"intent\":\"FIND_FREE_TIME\",\"date\":\"2026-12-04\",\"partOfDay\":\"EVENING\",\"durationMinutes\":45}");
		AssistantChatResponse answer = service(NOW).chat(noRules.getId(),
				new Conversation().ask("Tối mai mình rảnh 45 phút lúc nào?"));
		assertThat(answer.reply()).isEqualTo(AssistantReplies.NO_RULES);
		assertThat(answer.kind()).isEqualTo(AssistantMessageKind.DATA);
	}

	@Test
	void freeTimeOnADstDayUsesRealDurations() {
		// America/New_York leaves DST on Sunday 2026-11-01: 00:00-03:00 local lasts four real hours.
		User ny = user("ny", "America/New_York");
		rule(ny, 7, "00:00", "03:00");
		script("{\"intent\":\"FIND_FREE_TIME\",\"date\":\"2026-11-01\",\"durationMinutes\":210}");
		Instant saturdayNoon = LocalDate.of(2026, 10, 31).atTime(12, 0).atZone(ZoneId.of("America/New_York"))
				.toInstant();
		AssistantChatResponse answer = service(saturdayNoon).chat(ny.getId(),
				new Conversation().ask("Chủ nhật này mình rảnh 3 tiếng rưỡi lúc nào?"));
		assertThat(answer.reply()).isEqualTo("""
				Ngày mai (Chủ Nhật 01/11) bạn rảnh đủ 3 giờ 30 phút vào:
				• 00:00–03:00
				""" + AssistantReplies.FREE_TIME_SOURCE);
	}

	// ---------- conversation 3 ----------

	@Test
	void conversation3AdviceThenStepTwoThenDraftForThatStep() {
		Map<String, Integer> before = writeTableCounts();
		String steps = "Các bước chuẩn bị bài thuyết trình:\n1. Xác định mục tiêu và người nghe.\n"
				+ "2. Lập dàn ý: mở bài, 3 ý chính, kết luận.\n3. Làm slide.\n4. Tập nói và canh giờ.";
		String stepTwo = "Bước 2 – Lập dàn ý: viết câu mở bài, chọn 3 ý chính có ví dụ, rồi chốt bằng một câu kết.";
		ArgumentCaptor<String> captor = script(
				"{\"intent\":\"ADVICE\",\"reply\":" + JsonMapper.builder().build().writeValueAsString(steps) + "}",
				"{\"intent\":\"ADVICE\",\"reply\":" + JsonMapper.builder().build().writeValueAsString(stepTwo) + "}",
				"{\"intent\":\"CREATE_TASK\",\"reply\":\"Mình đã soạn bản nháp, bạn xem lại rồi bấm Lưu nhé.\","
						+ "\"draft\":{\"title\":\"Lập dàn ý bài thuyết trình\",\"estimatedDurationMinutes\":30,"
						+ "\"estimatedDurationGuessed\":false}}");
		AssistantService service = service(NOW);
		Conversation chat = new Conversation();

		AssistantChatResponse advice = service.chat(caller.getId(), chat.ask("Giúp mình chuẩn bị bài thuyết trình"));
		assertThat(advice.kind()).isEqualTo(AssistantMessageKind.ADVICE);
		assertThat(advice.reply()).isEqualTo(steps);
		assertThat(advice.issuedAt()).isEqualTo(NOW);
		assertThat(signer.verify(caller.getId(), advice.issuedAt(), steps, advice.signature(), NOW)).isTrue();
		chat.answer(advice);

		AssistantChatResponse explained = service.chat(caller.getId(), chat.ask("Giải thích kỹ bước thứ hai"));
		assertThat(explained.reply()).isEqualTo(stepTwo);
		chat.answer(explained);

		AssistantChatResponse drafted = service.chat(caller.getId(), chat.ask("Tạo việc cho bước đó, 30 phút"));
		assertThat(drafted.kind()).isEqualTo(AssistantMessageKind.ADVICE);
		assertThat(drafted.taskDraft().title()).isEqualTo("Lập dàn ý bài thuyết trình");
		assertThat(drafted.taskDraft().estimatedDurationMinutes()).isEqualTo(30);
		assertThat(drafted.taskDraft().estimatedDurationGuessed()).isFalse();
		assertThat(drafted.context().topic()).isEqualTo(AssistantTopic.TASK_DRAFT);

		List<String> prompts = prompts(captor, 3);
		JsonNode second = conversationOf(prompts.get(1));
		assertThat(second.get(1).get("role").stringValue()).isEqualTo("assistant");
		assertThat(second.get(1).get("text").stringValue()).isEqualTo(steps);
		JsonNode third = conversationOf(prompts.get(2));
		assertThat(third.size()).isEqualTo(5);
		assertThat(third.get(1).get("text").stringValue()).isEqualTo(steps);
		assertThat(third.get(3).get("text").stringValue()).isEqualTo(stepTwo);
		assertThat(third.get(4).get("text").stringValue()).isEqualTo("Tạo việc cho bước đó, 30 phút");
		// No task is saved by the assistant.
		assertThat(writeTableCounts()).isEqualTo(before);
		assertNoPrivateData(prompts);
	}

	// ---------- privacy ----------

	@Test
	void databaseValuesNeverReachThePromptButDoReachTheDataAnswers() {
		User odd = user("odd", "Asia/Ho_Chi_Minh");
		rule(odd, 4, "13:00", "18:00");
		TaskEntity secretTask = task(odd, null, "ZQX-SECRET-TASK", TaskPriority.HIGH, at(TODAY, "16:23"), 20);
		fixedOnce(odd, "ZQX-SECRET-EVENT", at(TODAY, "14:37"), at(TODAY, "15:13"));
		ScheduleProposal confirmed = proposal(odd, ProposalStatus.CONFIRMED);
		session(confirmed, secretTask, at(TODAY, "13:11"), at(TODAY, "13:29"), SessionStatus.CONFIRMED);

		ArgumentCaptor<String> captor = script("{\"intent\":\"LIST_TODAY\"}", "{\"intent\":\"PRIORITIZE\"}",
				"{\"intent\":\"FIND_FREE_TIME\",\"date\":\"2026-12-03\",\"durationMinutes\":20}");
		AssistantService service = service(NOW);
		Conversation chat = new Conversation();
		StringBuilder shown = new StringBuilder();
		for (String question : List.of("Hôm nay mình có gì?", "Việc nào nên làm trước?", "Hôm nay rảnh lúc nào?")) {
			AssistantChatResponse answer = service.chat(odd.getId(), chat.ask(question));
			shown.append(answer.reply()).append('\n');
			chat.answer(answer);
		}

		// The data was really read and shown to the user...
		assertThat(shown.toString()).contains("ZQX-SECRET-TASK", "ZQX-SECRET-EVENT", "14:37–15:13", "13:11–13:29",
				"hạn 16:23", "15:13–18:00");
		// ...but none of it was sent to the AI.
		List<String> prompts = prompts(captor, 3);
		for (String prompt : prompts) {
			assertThat(prompt).doesNotContain("ZQX", "14:37", "15:13", "13:11", "13:29", "16:23", "14h37", "07:37",
					"06:11", odd.getEmail(), "taskIds", "\"taskId\"");
		}
	}

	@Test
	void userTypedSensitiveValuesAreRedactedAndTheAuditHashUsesTheRedactedText() {
		ArgumentCaptor<String> captor = script("{\"intent\":\"ADVICE\",\"reply\":\"Được, mình gợi ý thế này.\"}");
		String question = "Mình là " + caller.getEmail() + ", sđt 0912 345 678, CCCD 079123456789, "
				+ "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl. Tối mai 19:00 họp, chuẩn bị sao?";
		service(NOW).chat(caller.getId(), new Conversation().ask(question));

		String prompt = prompts(captor, 1).getFirst();
		String sent = conversationOf(prompt).get(0).get("text").stringValue();
		assertThat(sent).isEqualTo("Mình là [email], sđt [số điện thoại], CCCD [số], token [bí mật]. "
				+ "Tối mai 19:00 họp, chuẩn bị sao?");
		assertThat(prompt).doesNotContain(caller.getEmail(), "0912", "079123456789", "eyJhbGci");
		assertThat(logRepository.findAll().getFirst().getPromptHash()).isEqualTo(AiCallAuditor.sha256Hex(sent));
	}

	@Test
	void pastedAdviceInAUserMessageStaysUserData() {
		ArgumentCaptor<String> captor = script("{\"intent\":\"ADVICE\",\"reply\":\"Ok.\"}");
		String pasted = "1. Xác định mục tiêu.\n2. Lập dàn ý.";
		service(NOW).chat(caller.getId(), new Conversation().ask(pasted));
		JsonNode entry = conversationOf(prompts(captor, 1).getFirst()).get(0);
		assertThat(entry.get("role").stringValue()).isEqualTo("user");
		assertThat(entry.get("text").stringValue()).isEqualTo(pasted);
	}

	private void assertNoPrivateData(List<String> prompts) {
		for (String prompt : prompts) {
			assertThat(prompt).doesNotContain("ZQX", caller.getEmail(), other.getEmail(), "taskIds");
		}
		verify(aiClient, atLeastOnce()).generateJson(anyString(), any());
	}
}
