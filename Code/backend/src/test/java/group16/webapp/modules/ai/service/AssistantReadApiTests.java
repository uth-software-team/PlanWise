package group16.webapp.modules.ai.service;

import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.availability.api.CalendarApi;
import group16.webapp.modules.availability.api.CalendarApi.AgendaItem;
import group16.webapp.modules.availability.api.CalendarApi.AgendaKind;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.group.api.GroupRole;
import group16.webapp.modules.group.entity.GroupMember;
import group16.webapp.modules.group.entity.TeamGroup;
import group16.webapp.modules.groupevent.api.InviteeStatus;
import group16.webapp.modules.schedule.api.ProposalStatus;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.schedule.api.ScheduleApi.RankedTask;
import group16.webapp.modules.schedule.api.SessionStatus;
import group16.webapp.modules.schedule.domain.ScheduleProposal;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.api.TaskStatus;
import group16.webapp.modules.task.entity.TaskEntity;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * The read-only module APIs added for the assistant (H2, real modules): PROPOSED session count, free intervals,
 * ranked tasks and the agenda. All are scoped to the given user and never write.
 */
class AssistantReadApiTests extends AssistantTestSupport {

	@Autowired
	ScheduleApi scheduleApi;

	@Autowired
	CalendarApi calendarApi;

	private final Instant dayStart = at(TODAY, "00:00");
	private final Instant dayEnd = at(TOMORROW, "00:00");

	@Test
	void proposedCountIsTheCallersActiveDraftSessionsOfThatDayOnly() {
		User caller = user("caller", "Asia/Ho_Chi_Minh");
		User other = user("other", "Asia/Ho_Chi_Minh");
		TaskEntity task = task(caller, null, "Ôn thi", TaskPriority.HIGH, null, 60);
		TaskEntity otherTask = task(other, null, "Khác", TaskPriority.HIGH, null, 60);

		ScheduleProposal draft = proposal(caller, ProposalStatus.PROPOSED);
		session(draft, task, at(TODAY, "19:00"), at(TODAY, "20:00"), SessionStatus.PROPOSED);
		session(draft, task, at(TOMORROW, "19:00"), at(TOMORROW, "20:00"), SessionStatus.PROPOSED);
		// Ends exactly at 00:00 today: half-open, not on today.
		session(draft, task, at(TODAY.minusDays(1), "23:00"), dayStart, SessionStatus.PROPOSED);
		ScheduleProposal superseded = proposal(caller, ProposalStatus.CANCELLED);
		session(superseded, task, at(TODAY, "09:00"), at(TODAY, "10:00"), SessionStatus.CANCELLED);
		// Inconsistent row (PROPOSED session in a cancelled batch): never counted.
		session(superseded, task, at(TODAY, "11:00"), at(TODAY, "12:00"), SessionStatus.PROPOSED);
		ScheduleProposal otherDraft = proposal(other, ProposalStatus.PROPOSED);
		session(otherDraft, otherTask, at(TODAY, "19:00"), at(TODAY, "20:00"), SessionStatus.PROPOSED);

		assertThat(scheduleApi.proposedSessionCount(caller.getId(), dayStart, dayEnd)).isEqualTo(1);
		assertThat(scheduleApi.proposedSessionCount(caller.getId(), dayEnd, at(TODAY.plusDays(2), "00:00")))
				.isEqualTo(1);
		assertThat(scheduleApi.proposedSessionCount(other.getId(), dayStart, dayEnd)).isEqualTo(1);
		assertThat(scheduleApi.proposedSessionCount(caller.getId(), dayEnd, dayStart)).isZero();
	}

	@Test
	void freeIntervalsSubtractFixedAcceptedGroupEventsAndCommittedSessions() {
		User caller = user("caller", "Asia/Ho_Chi_Minh");
		User leader = user("leader", "Asia/Ho_Chi_Minh");
		TeamGroup group = group(leader);
		member(group, caller, GroupRole.MEMBER);
		assertThat(scheduleApi.freeIntervals(caller.getId(), dayStart, dayEnd)).as("no rule").isEmpty();

		rule(caller, 4, "07:00", "12:00");
		fixedOnce(caller, "Lớp", at(TODAY, "08:00"), at(TODAY, "09:00"));
		groupEvent(group, leader, caller, "Họp", at(TODAY, "10:00"), at(TODAY, "10:30"), InviteeStatus.ACCEPTED);
		groupEvent(group, leader, caller, "Chờ", at(TODAY, "07:00"), at(TODAY, "07:30"), InviteeStatus.PENDING);
		groupEvent(group, leader, caller, "Từ chối", at(TODAY, "11:30"), at(TODAY, "12:00"), InviteeStatus.DECLINED);
		TaskEntity task = task(caller, null, "Ôn thi", TaskPriority.HIGH, null, 60);
		session(proposal(caller, ProposalStatus.CONFIRMED), task, at(TODAY, "11:00"), at(TODAY, "11:15"),
				SessionStatus.CONFIRMED);
		session(proposal(caller, ProposalStatus.PROPOSED), task, at(TODAY, "09:00"), at(TODAY, "10:00"),
				SessionStatus.PROPOSED);

		assertThat(scheduleApi.freeIntervals(caller.getId(), dayStart, dayEnd)).containsExactly(
				new TimeRange(at(TODAY, "07:00"), at(TODAY, "08:00")),
				new TimeRange(at(TODAY, "09:00"), at(TODAY, "10:00")),
				new TimeRange(at(TODAY, "10:30"), at(TODAY, "11:00")),
				new TimeRange(at(TODAY, "11:15"), at(TODAY, "12:00")));
		// Clipped to the asked window.
		assertThat(scheduleApi.freeIntervals(caller.getId(), at(TODAY, "07:30"), at(TODAY, "08:30")))
				.containsExactly(new TimeRange(at(TODAY, "07:30"), at(TODAY, "08:00")));
	}

	@Test
	void rankedTasksAreTheEligibleTasksInTheEngineOrder() {
		User caller = user("caller", "Asia/Ho_Chi_Minh");
		User leader = user("leader", "Asia/Ho_Chi_Minh");
		TeamGroup group = group(leader);
		member(group, caller, GroupRole.MEMBER);
		TeamGroup left = group(leader);
		GroupMember leftMembership = member(left, caller, GroupRole.MEMBER);

		TaskEntity low = task(caller, null, "Thấp", TaskPriority.LOW, at(TODAY, "10:00"), 30);
		TaskEntity highLate = task(caller, null, "Cao muộn", TaskPriority.HIGH, at(TOMORROW, "10:00"), 30);
		TaskEntity highSoonLong = task(caller, null, "Cao sớm dài", TaskPriority.HIGH, at(TODAY, "20:00"), 90);
		TaskEntity highSoonShort = task(caller, null, "Cao sớm ngắn", TaskPriority.HIGH, at(TODAY, "20:00"), 30);
		TaskEntity done = task(caller, null, "Xong", TaskPriority.URGENT, at(TODAY, "10:00"), 30);
		done.setStatus(TaskStatus.COMPLETED);
		taskRepository.save(done);
		TaskEntity accepted = task(leader, group.getId(), "Nhóm đã nhận", TaskPriority.URGENT, null, 30);
		assignment(accepted, caller, leader, true);
		TaskEntity pending = task(leader, group.getId(), "Nhóm chờ", TaskPriority.URGENT, null, 30);
		assignment(pending, caller, leader, false);
		TaskEntity formerGroup = task(leader, left.getId(), "Nhóm đã rời", TaskPriority.URGENT, null, 30);
		assignment(formerGroup, caller, leader, true);
		leave(leftMembership);
		// 60 of the 90 minutes are already confirmed: remaining 30 ties with the short one, createdAt decides.
		session(proposal(caller, ProposalStatus.CONFIRMED), highSoonLong, at(TODAY, "07:00"), at(TODAY, "08:00"),
				SessionStatus.CONFIRMED);

		List<RankedTask> ranked = scheduleApi.rankedTasks(caller.getId());
		assertThat(ranked).extracting(RankedTask::taskId).containsExactly(accepted.getId(), highSoonLong.getId(),
				highSoonShort.getId(), highLate.getId(), low.getId());
		assertThat(ranked.get(1).remainingMinutes()).isEqualTo(30);
	}

	@Test
	void agendaIsTheCallersConfirmedCalendarOnly() {
		User caller = user("caller", "Asia/Ho_Chi_Minh");
		User other = user("other", "Asia/Ho_Chi_Minh");
		User leader = user("leader", "Asia/Ho_Chi_Minh");
		TeamGroup group = group(leader);
		member(group, caller, GroupRole.MEMBER);
		TaskEntity task = task(caller, null, "Báo cáo", TaskPriority.HIGH, null, 120);
		fixedOnce(caller, "Lớp", at(TODAY, "08:00"), at(TODAY, "09:00"));
		fixedOnce(other, "Của người khác", at(TODAY, "08:00"), at(TODAY, "09:00"));
		groupEvent(group, leader, caller, "Họp", at(TODAY, "10:00"), at(TODAY, "10:30"), InviteeStatus.ACCEPTED);
		groupEvent(group, leader, caller, "Chờ", at(TODAY, "11:00"), at(TODAY, "11:30"), InviteeStatus.PENDING);
		ScheduleProposal confirmed = proposal(caller, ProposalStatus.CONFIRMED);
		session(confirmed, task, at(TODAY, "13:00"), at(TODAY, "14:00"), SessionStatus.CONFIRMED);
		session(confirmed, task, at(TODAY, "07:00"), at(TODAY, "07:30"), SessionStatus.COMPLETED);
		session(proposal(caller, ProposalStatus.PROPOSED), task, at(TODAY, "15:00"), at(TODAY, "16:00"),
				SessionStatus.PROPOSED);

		List<AgendaItem> agenda = calendarApi.agenda(caller.getId(), dayStart, dayEnd);
		assertThat(agenda).extracting(AgendaItem::kind, AgendaItem::title, AgendaItem::completed).containsExactly(
				org.assertj.core.groups.Tuple.tuple(AgendaKind.SESSION, "Báo cáo", true),
				org.assertj.core.groups.Tuple.tuple(AgendaKind.FIXED_EVENT, "Lớp", false),
				org.assertj.core.groups.Tuple.tuple(AgendaKind.GROUP_EVENT, "Họp", false),
				org.assertj.core.groups.Tuple.tuple(AgendaKind.SESSION, "Báo cáo", false));
		assertThat(calendarApi.agenda(caller.getId(), dayEnd, dayStart)).isEmpty();
	}
}
