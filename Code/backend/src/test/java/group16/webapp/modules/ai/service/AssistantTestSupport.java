package group16.webapp.modules.ai.service;

import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.dto.AssistantChatRequest;
import group16.webapp.modules.ai.dto.AssistantChatResponse;
import group16.webapp.modules.ai.dto.AssistantContext;
import group16.webapp.modules.ai.dto.AssistantMessage;
import group16.webapp.modules.ai.dto.AssistantMessageKind;
import group16.webapp.modules.ai.dto.AssistantRole;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.assignment.repository.TaskAssignmentRepository;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.availability.api.RecurrenceType;
import group16.webapp.modules.availability.entity.AvailabilityRuleEntity;
import group16.webapp.modules.availability.entity.FixedEventEntity;
import group16.webapp.modules.availability.repository.AvailabilityRuleRepository;
import group16.webapp.modules.availability.repository.FixedEventRepository;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.group.repository.GroupMemberRepository;
import group16.webapp.modules.group.repository.TeamGroupRepository;
import group16.webapp.modules.groupevent.api.InviteeStatus;
import group16.webapp.modules.groupevent.entity.GroupEvent;
import group16.webapp.modules.groupevent.entity.GroupEventInvitee;
import group16.webapp.modules.groupevent.repository.GroupEventInviteeRepository;
import group16.webapp.modules.groupevent.repository.GroupEventRepository;
import group16.webapp.modules.schedule.api.ProposalSource;
import group16.webapp.modules.schedule.api.ProposalStatus;
import group16.webapp.modules.schedule.api.SessionStatus;
import group16.webapp.modules.schedule.domain.ScheduleProposal;
import group16.webapp.modules.schedule.domain.ScheduleSession;
import group16.webapp.modules.schedule.repository.ScheduleProposalRepository;
import group16.webapp.modules.schedule.repository.ScheduleSessionRepository;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.entity.TaskEntity;
import group16.webapp.modules.task.repository.TaskRepository;
import org.junit.jupiter.api.AfterEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Real modules on H2 (test profile) with a mocked {@link AiClient}: seeds users, tasks, rules, fixed events, groups,
 * group events, assignments, proposals and sessions through the real repositories, and builds the
 * {@link AssistantService} with a fixed {@link Clock}. Not transactional: every call commits; {@link #cleanUp} empties
 * the tables it touched.
 */
@SpringBootTest
@ActiveProfiles("test")
abstract class AssistantTestSupport {

	static final ZoneId HCM = ZoneId.of("Asia/Ho_Chi_Minh");
	/** Thursday 2026-12-03. */
	static final LocalDate TODAY = LocalDate.of(2026, 12, 3);
	static final LocalDate TOMORROW = TODAY.plusDays(1);
	/** 08:00 on TODAY in Asia/Ho_Chi_Minh. */
	static final Instant NOW = at(TODAY, "08:00");

	@MockitoBean
	AiClient aiClient;

	@Autowired UserRepository userRepository;
	@Autowired TaskRepository taskRepository;
	@Autowired AvailabilityRuleRepository ruleRepository;
	@Autowired FixedEventRepository fixedEventRepository;
	@Autowired TeamGroupRepository groupRepository;
	@Autowired GroupMemberRepository memberRepository;
	@Autowired GroupEventRepository groupEventRepository;
	@Autowired GroupEventInviteeRepository inviteeRepository;
	@Autowired TaskAssignmentRepository assignmentRepository;
	@Autowired ScheduleProposalRepository proposalRepository;
	@Autowired ScheduleSessionRepository sessionRepository;
	@Autowired JdbcTemplate jdbc;

	@Autowired UserApi userApi;
	@Autowired AiRequestLogWriter logWriter;
	@Autowired AssistantIntentValidator intentValidator;
	@Autowired AssistantDataService dataService;
	@Autowired AdviceSigner signer;
	@Autowired UserTextRedactor redactor;
	@Autowired AiRateLimits rateLimits;

	@AfterEach
	void cleanUp() {
		for (String table : List.of("ai_request_logs", "schedule_sessions", "schedule_proposals", "task_assignments",
				"group_event_invitees", "group_events", "group_members", "team_groups", "fixed_events",
				"availability_rules", "notifications", "tasks", "users")) {
			jdbc.update("DELETE FROM " + table);
		}
	}

	AssistantService service(Instant now) {
		return new AssistantService(userApi, aiClient, logWriter, intentValidator, dataService, signer, redactor,
				rateLimits, Clock.fixed(now, ZoneOffset.UTC));
	}

	static Instant at(LocalDate date, String time) {
		return date.atTime(LocalTime.parse(time)).atZone(HCM).toInstant();
	}

	// ---------- seeding ----------

	User user(String name, String timezone) {
		User user = new User(name + "-" + UUID.randomUUID() + "@example.com", "$2a$10$hash", name, timezone);
		// Whole-day planning window: these tests declare hours outside the 08:00-18:00 default (SCH-PW).
		user.updatePlanningWindow(LocalTime.MIDNIGHT, LocalTime.of(23, 59, 59));
		return userRepository.save(user);
	}

	TaskEntity task(User owner, Long groupId, String title, TaskPriority priority, Instant deadline, int minutes) {
		TaskEntity task = new TaskEntity();
		task.setOwnerUserId(owner.getId());
		task.setGroupId(groupId);
		task.setTitle(title);
		task.setDescription("");
		task.setPriority(priority);
		task.setCategory(TaskCategory.STUDY);
		task.setDeadline(deadline);
		task.setEstimatedDurationMinutes(minutes);
		return taskRepository.save(task);
	}

	/** Weekly rule, ISO day of week (1 = Monday). */
	void rule(User user, int dayOfWeek, String start, String end) {
		AvailabilityRuleEntity rule = new AvailabilityRuleEntity();
		rule.setUserId(user.getId());
		rule.setDayOfWeek((short) dayOfWeek);
		rule.setStartTime(LocalTime.parse(start));
		rule.setEndTime(LocalTime.parse(end));
		rule.setActive(true);
		ruleRepository.save(rule);
	}

	void fixedOnce(User user, String title, Instant start, Instant end) {
		FixedEventEntity event = new FixedEventEntity();
		event.setUserId(user.getId());
		event.setTitle(title);
		event.setRecurrenceType(RecurrenceType.ONCE);
		event.setStartAt(start);
		event.setEndAt(end);
		fixedEventRepository.save(event);
	}

	TeamGroup group(User leader) {
		TeamGroup group = groupRepository.save(new TeamGroup(leader.getId(), "Nhóm", "seeded"));
		member(group, leader, GroupRole.LEADER);
		return group;
	}

	GroupMember member(TeamGroup group, User user, GroupRole role) {
		return memberRepository.save(new GroupMember(group.getId(), user.getId(), role,
				Instant.now().minusSeconds(86_400)));
	}

	void leave(GroupMember membership) {
		membership.deactivate(Instant.now());
		memberRepository.save(membership);
	}

	void groupEvent(TeamGroup group, User organizer, User invitee, String title, Instant start, Instant end,
	                InviteeStatus response) {
		GroupEvent event = groupEventRepository.save(new GroupEvent(group.getId(), organizer.getId(), title, null,
				null, start, end));
		GroupEventInvitee row = new GroupEventInvitee(event.getId(), invitee.getId());
		if (response != InviteeStatus.PENDING) {
			row.respond(response, Instant.now());
		}
		inviteeRepository.save(row);
	}

	TaskAssignment assignment(TaskEntity task, User assignee, User leader, boolean accepted) {
		TaskAssignment assignment = new TaskAssignment(task.getId(), assignee.getId(), leader.getId());
		if (accepted) {
			assignment.accept(Instant.now());
		}
		return assignmentRepository.save(assignment);
	}

	ScheduleProposal proposal(User user, ProposalStatus status) {
		ScheduleProposal proposal = new ScheduleProposal();
		proposal.setUserId(user.getId());
		proposal.setWeekStart(TODAY.minusDays(3));
		proposal.setHorizonStart(at(TODAY.minusDays(3), "00:00"));
		proposal.setHorizonEnd(at(TODAY.plusDays(4), "00:00"));
		proposal.setSource(ProposalSource.ENGINE);
		proposal.setStatus(status);
		return proposalRepository.save(proposal);
	}

	ScheduleSession session(ScheduleProposal proposal, TaskEntity task, Instant start, Instant end,
	                        SessionStatus status) {
		ScheduleSession session = new ScheduleSession();
		session.setProposalId(proposal.getId());
		session.setTaskId(task.getId());
		session.setUserId(proposal.getUserId());
		session.setStartAt(start);
		session.setEndAt(end);
		session.setStatus(status);
		if (status == SessionStatus.CANCELLED) {
			session.cancel("SUPERSEDED", NOW);
		}
		return sessionRepository.save(session);
	}

	// ---------- conversation helpers ----------

	/** Keeps the conversation exactly as the frontend sends it back (DATA without text, ADVICE signed). */
	static final class Conversation {
		final List<AssistantMessage> messages = new ArrayList<>();
		AssistantContext context;

		AssistantChatRequest ask(String text) {
			messages.add(new AssistantMessage(AssistantRole.USER, null, text, null, null, null));
			return new AssistantChatRequest(List.copyOf(messages), context);
		}

		void answer(AssistantChatResponse response) {
			if (response.kind() == AssistantMessageKind.ADVICE) {
				messages.add(new AssistantMessage(AssistantRole.ASSISTANT, AssistantMessageKind.ADVICE,
						response.reply(), response.issuedAt(), response.signature(), null));
			} else {
				messages.add(new AssistantMessage(AssistantRole.ASSISTANT, AssistantMessageKind.DATA, null, null, null,
						response.data()));
			}
			context = response.context();
		}
	}
}
