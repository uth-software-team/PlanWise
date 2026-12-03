package group16.webapp.modules.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.modules.ai.service.AiRequestLogWriter;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.schedule.api.ProposalSource;
import group16.webapp.modules.schedule.api.ProposalStatus;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.schedule.api.SessionStatus;
import group16.webapp.modules.schedule.domain.ScheduleProposal;
import group16.webapp.modules.schedule.domain.ScheduleSession;
import group16.webapp.modules.schedule.repository.ScheduleProposalRepository;
import group16.webapp.modules.schedule.repository.ScheduleSessionRepository;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.entity.TaskEntity;
import group16.webapp.modules.task.repository.TaskRepository;
import group16.webapp.support.PostgresContainerTest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * PostgreSQL (Flyway, validate): V22 widens the ai_request_logs request type check, and the PROPOSED session count
 * query of the assistant runs against the real schema (join on schedule_proposals, half-open bounds, owner scope).
 */
class AssistantPgTests extends PostgresContainerTest {

	private static final ZoneId HCM = ZoneId.of("Asia/Ho_Chi_Minh");
	private static final LocalDate TODAY = LocalDate.of(2026, 12, 3);

	@Autowired AiRequestLogWriter logWriter;
	@Autowired UserRepository userRepository;
	@Autowired TaskRepository taskRepository;
	@Autowired ScheduleProposalRepository proposalRepository;
	@Autowired ScheduleSessionRepository sessionRepository;
	@Autowired ScheduleApi scheduleApi;
	@Autowired JdbcTemplate jdbc;

	private final List<Long> userIds = new ArrayList<>();

	@AfterEach
	void cleanUp() {
		for (Long id : userIds) {
			jdbc.update("DELETE FROM ai_request_logs WHERE user_id = ?", id);
			jdbc.update("DELETE FROM schedule_sessions WHERE user_id = ?", id);
			jdbc.update("DELETE FROM schedule_proposals WHERE user_id = ?", id);
			jdbc.update("DELETE FROM tasks WHERE owner_user_id = ?", id);
			jdbc.update("DELETE FROM users WHERE id = ?", id);
		}
		userIds.clear();
	}

	private User user() {
		User user = userRepository.save(new User("assistant-pg-" + System.nanoTime() + "@example.com", "$2a$10$hash",
				"PG", "Asia/Ho_Chi_Minh"));
		userIds.add(user.getId());
		return user;
	}

	private static Instant at(LocalDate date, String time) {
		return date.atTime(LocalTime.parse(time)).atZone(HCM).toInstant();
	}

	@Test
	void v22AllowsAssistantChatAndKeepsRejectingUnknownTypes() {
		Long userId = user().getId();
		logWriter.recordAssistantChat(userId, "a".repeat(64), 12, 30, null);
		logWriter.record(userId, "b".repeat(64), 3, 10, null);
		assertThat(jdbc.queryForList("SELECT request_type FROM ai_request_logs WHERE user_id = ? ORDER BY id",
				String.class, userId)).containsExactly("ASSISTANT_CHAT", "TASK_PARSE");
		assertThatThrownBy(() -> jdbc.update("INSERT INTO ai_request_logs (user_id, request_type, prompt_hash, "
				+ "latency_ms, success) VALUES (?, 'OTHER', ?, 1, true)", userId, "c".repeat(64)))
				.isInstanceOf(DataIntegrityViolationException.class);
	}

	@Test
	void proposedCountOnPostgres() {
		User caller = user();
		User other = user();
		TaskEntity task = task(caller);
		TaskEntity otherTask = task(other);
		ScheduleProposal draft = proposal(caller, ProposalStatus.PROPOSED);
		session(draft, task, at(TODAY, "19:00"), at(TODAY, "20:00"), SessionStatus.PROPOSED);
		session(draft, task, at(TODAY.plusDays(1), "19:00"), at(TODAY.plusDays(1), "20:00"), SessionStatus.PROPOSED);
		session(draft, task, at(TODAY.minusDays(1), "23:00"), at(TODAY, "00:00"), SessionStatus.PROPOSED);
		ScheduleProposal superseded = proposal(caller, ProposalStatus.CANCELLED);
		session(superseded, task, at(TODAY, "09:00"), at(TODAY, "10:00"), SessionStatus.CANCELLED);
		ScheduleProposal otherDraft = proposal(other, ProposalStatus.PROPOSED);
		session(otherDraft, otherTask, at(TODAY, "19:00"), at(TODAY, "20:00"), SessionStatus.PROPOSED);

		assertThat(scheduleApi.proposedSessionCount(caller.getId(), at(TODAY, "00:00"), at(TODAY.plusDays(1), "00:00")))
				.isEqualTo(1);
	}

	private TaskEntity task(User owner) {
		TaskEntity task = new TaskEntity();
		task.setOwnerUserId(owner.getId());
		task.setTitle("Ôn thi");
		task.setDescription("");
		task.setPriority(TaskPriority.HIGH);
		task.setCategory(TaskCategory.STUDY);
		task.setEstimatedDurationMinutes(60);
		return taskRepository.save(task);
	}

	private ScheduleProposal proposal(User user, ProposalStatus status) {
		ScheduleProposal proposal = new ScheduleProposal();
		proposal.setUserId(user.getId());
		proposal.setWeekStart(LocalDate.of(2026, 11, 30));
		proposal.setHorizonStart(at(LocalDate.of(2026, 11, 30), "00:00"));
		proposal.setHorizonEnd(at(LocalDate.of(2026, 12, 7), "00:00"));
		proposal.setSource(ProposalSource.ENGINE);
		proposal.setStatus(status);
		if (status == ProposalStatus.CANCELLED) {
			proposal.cancel("SUPERSEDED");
		}
		return proposalRepository.save(proposal);
	}

	private void session(ScheduleProposal proposal, TaskEntity task, Instant start, Instant end, SessionStatus status) {
		ScheduleSession session = new ScheduleSession();
		session.setProposalId(proposal.getId());
		session.setTaskId(task.getId());
		session.setUserId(proposal.getUserId());
		session.setStartAt(start);
		session.setEndAt(end);
		session.setStatus(status);
		if (status == SessionStatus.CANCELLED) {
			session.cancel("SUPERSEDED", Instant.now());
		}
		sessionRepository.save(session);
	}
}
