package group16.webapp.modules.ai.service;

import group16.webapp.modules.ai.dto.AssistantContext;
import group16.webapp.modules.ai.dto.AssistantDataRef;
import group16.webapp.modules.ai.dto.AssistantLimits;
import group16.webapp.modules.ai.dto.AssistantTopic;
import group16.webapp.modules.ai.dto.PartOfDay;
import group16.webapp.modules.availability.api.AvailabilityApi;
import group16.webapp.modules.availability.api.CalendarApi;
import group16.webapp.modules.availability.api.CalendarApi.AgendaItem;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.schedule.api.ScheduleApi.RankedTask;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskSummary;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Read-only answers of the assistant from the caller's own data (DATA answers). Uses only the public module APIs
 * (CG-06) and never writes. Every query is scoped to the authenticated {@code userId}; task ids carried in the
 * client context are only intersected with the caller's currently eligible tasks.
 */
@Service
public class AssistantDataService {

    /** A DATA answer: the text shown to the user, its topic reference and the next context. */
    record DataAnswer(String reply, AssistantDataRef ref, AssistantContext context) {
    }

    private final CalendarApi calendarApi;
    private final ScheduleApi scheduleApi;
    private final AvailabilityApi availabilityApi;
    private final TaskApi taskApi;

    public AssistantDataService(CalendarApi calendarApi, ScheduleApi scheduleApi, AvailabilityApi availabilityApi,
                                TaskApi taskApi) {
        this.calendarApi = calendarApi;
        this.scheduleApi = scheduleApi;
        this.availabilityApi = availabilityApi;
        this.taskApi = taskApi;
    }

    /** "Hôm nay mình có gì?": confirmed calendar of the day, open tasks due that day, count of PROPOSED sessions. */
    DataAnswer agenda(Long userId, LocalDate date, ZoneId zone, Instant now) {
        LocalDate today = now.atZone(zone).toLocalDate();
        AssistantReplies text = new AssistantReplies(zone, today);
        Instant dayStart = date.atStartOfDay(zone).toInstant();
        Instant dayEnd = date.plusDays(1).atStartOfDay(zone).toInstant();

        List<AgendaItem> items = calendarApi.agenda(userId, dayStart, dayEnd);
        List<RankedTask> due = scheduleApi.rankedTasks(userId).stream()
                .filter(t -> t.deadline() != null && !t.deadline().isBefore(dayStart) && t.deadline().isBefore(dayEnd))
                .sorted(Comparator.comparing(RankedTask::deadline))
                .toList();
        Map<Long, String> titles = titles(due.stream().map(RankedTask::taskId).toList());
        List<RankedTask> shown = due.stream().filter(t -> titles.containsKey(t.taskId())).toList();
        int proposed = scheduleApi.proposedSessionCount(userId, dayStart, dayEnd);

        StringBuilder reply = new StringBuilder(AssistantReplies.capitalize(text.day(date))).append(":\n");
        if (items.isEmpty()) {
            reply.append("Lịch đã xác nhận: không có.\n");
        } else {
            reply.append("Lịch đã xác nhận:\n");
            items.forEach(item -> reply.append(text.agendaLine(item, date)).append('\n'));
        }
        String dueLabel = date.equals(today) ? "Việc đến hạn hôm nay" : "Việc đến hạn trong ngày";
        if (shown.isEmpty()) {
            reply.append(dueLabel).append(": không có.");
        } else {
            reply.append(dueLabel).append(':');
            for (RankedTask task : shown) {
                reply.append("\n• ").append(titles.get(task.taskId())).append(" · ")
                        .append(text.deadline(task.deadline(), now)).append(" · ưu tiên ")
                        .append(AssistantReplies.priority(task.priority()));
            }
        }
        if (proposed > 0) {
            reply.append('\n').append(date.equals(today) ? "Bạn còn " : "Ngày này còn ").append(proposed)
                    .append(" phiên đề xuất chưa xác nhận.");
        }
        List<Long> ids = shown.stream().map(RankedTask::taskId).toList();
        return new DataAnswer(reply.toString(), new AssistantDataRef(AssistantTopic.TODAY, date, null, null),
                new AssistantContext(AssistantTopic.TODAY, date, null, null, ids));
    }

    /**
     * "Việc nào nên làm trước, vì sao?": ranks ALL eligible tasks in the engine's order first, keeps the ones of the
     * previous answer when the context names some, then takes at most {@value AssistantLimits#LIST_MAX}. Titles are
     * read only after that, for ids that came from the caller's own eligible set.
     */
    DataAnswer prioritize(Long userId, AssistantContext previous, ZoneId zone, Instant now) {
        LocalDate today = now.atZone(zone).toLocalDate();
        AssistantReplies text = new AssistantReplies(zone, today);
        List<RankedTask> ranked = scheduleApi.rankedTasks(userId);

        List<Long> hint = previous == null || previous.taskIds() == null ? List.of() : previous.taskIds();
        String notice = null;
        List<RankedTask> pool = ranked;
        if (!hint.isEmpty()) {
            Set<Long> wanted = new HashSet<>(hint);
            List<RankedTask> kept = ranked.stream().filter(t -> wanted.contains(t.taskId())).toList();
            if (kept.isEmpty()) {
                notice = "Các việc vừa nêu không còn việc nào đang mở, nên mình gợi ý từ các việc đang mở:";
            } else {
                pool = kept;
            }
        } else if (previous != null && previous.topic() == AssistantTopic.TODAY) {
            LocalDate day = previous.date() == null ? today : previous.date();
            notice = AssistantReplies.capitalize(text.day(day))
                    + " bạn không có việc đến hạn, nên mình gợi ý từ các việc đang mở:";
        }

        List<RankedTask> top = pool.stream().limit(AssistantLimits.LIST_MAX).toList();
        Map<Long, String> titles = titles(top.stream().map(RankedTask::taskId).toList());
        List<RankedTask> shown = top.stream().filter(t -> titles.containsKey(t.taskId())).toList();

        StringBuilder reply = new StringBuilder();
        if (notice != null) {
            reply.append(notice).append('\n');
        }
        if (shown.isEmpty()) {
            reply.append("Bạn không có việc đang mở nào.");
        } else {
            reply.append("Thứ tự nên làm:");
            int index = 1;
            for (RankedTask task : shown) {
                reply.append('\n').append(index++).append(". ").append(titles.get(task.taskId()))
                        .append(" — ưu tiên ").append(AssistantReplies.priority(task.priority()))
                        .append(", ").append(text.deadline(task.deadline(), now));
                if (task.remainingMinutes() > 0) {
                    reply.append(", cần khoảng ").append(AssistantReplies.minutes(task.remainingMinutes()));
                }
            }
            if (pool.size() > shown.size() && pool.size() > AssistantLimits.LIST_MAX) {
                reply.append("\nCòn ").append(pool.size() - AssistantLimits.LIST_MAX).append(" việc khác xếp sau.");
            }
            reply.append('\n').append(AssistantReplies.RANKING_REASON);
        }
        List<Long> ids = shown.stream().map(RankedTask::taskId).toList();
        return new DataAnswer(reply.toString(), new AssistantDataRef(AssistantTopic.PRIORITY, null, null, null),
                new AssistantContext(AssistantTopic.PRIORITY, previous == null ? null : previous.date(), null, null,
                        ids));
    }

    /**
     * "Tối mai mình rảnh 45 phút lúc nào?": the free time of {@code date} (inside {@code part} only when the user named
     * one), from now on for today, at least {@code minutes} long.
     */
    DataAnswer freeTime(Long userId, LocalDate date, PartOfDay part, Integer minutes, ZoneId zone, Instant now) {
        LocalDate today = now.atZone(zone).toLocalDate();
        AssistantReplies text = new AssistantReplies(zone, today);
        AssistantDataRef ref = new AssistantDataRef(AssistantTopic.FREE_TIME, date, part, minutes);
        AssistantContext context = new AssistantContext(AssistantTopic.FREE_TIME, date, part, minutes, null);
        String label = text.window(date, part);

        if (!availabilityApi.hasActiveRule(userId)) {
            return new DataAnswer(AssistantReplies.NO_RULES, ref, context);
        }
        Instant start = part == null ? date.atStartOfDay(zone).toInstant()
                : date.atTime(part.start()).atZone(zone).toInstant();
        Instant end = part == null ? date.plusDays(1).atStartOfDay(zone).toInstant()
                : date.atTime(part.end()).atZone(zone).toInstant();
        if (start.isBefore(now)) {
            start = now;
        }
        if (!start.isBefore(end)) {
            return new DataAnswer(AssistantReplies.capitalize(label) + " đã qua, mình không còn khung giờ nào để gợi ý.",
                    ref, context);
        }

        Duration needed = Duration.ofMinutes(minutes == null ? 1 : minutes);
        List<TimeRange> slots = scheduleApi.freeIntervals(userId, start, end).stream()
                .filter(slot -> Duration.between(slot.start(), slot.end()).compareTo(needed) >= 0)
                .toList();
        String length = minutes == null ? "" : " đủ " + AssistantReplies.minutes(minutes);
        if (slots.isEmpty()) {
            return new DataAnswer("Theo giờ rảnh bạn đã khai báo, " + label + " bạn không có khung nào" + length + ".\n"
                    + AssistantReplies.FREE_TIME_SOURCE, ref, context);
        }
        StringBuilder reply = new StringBuilder(AssistantReplies.capitalize(label)).append(" bạn rảnh")
                .append(length).append(" vào:");
        slots.stream().limit(AssistantLimits.LIST_MAX)
                .forEach(slot -> reply.append("\n• ").append(text.range(slot.start(), slot.end(), date)));
        if (slots.size() > AssistantLimits.LIST_MAX) {
            reply.append("\nvà ").append(slots.size() - AssistantLimits.LIST_MAX).append(" khung khác.");
        }
        reply.append('\n').append(AssistantReplies.FREE_TIME_SOURCE);
        return new DataAnswer(reply.toString(), ref, context);
    }

    /** Titles of the given (already permission-filtered) task ids; deleted tasks are absent. */
    private Map<Long, String> titles(List<Long> taskIds) {
        if (taskIds.isEmpty()) {
            return Map.of();
        }
        return taskApi.summaries(new LinkedHashSet<>(taskIds)).stream()
                .collect(Collectors.toMap(TaskSummary::taskId, TaskSummary::title, (a, b) -> a));
    }
}
