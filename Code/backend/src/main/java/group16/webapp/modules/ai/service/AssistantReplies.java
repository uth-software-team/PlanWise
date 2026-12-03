package group16.webapp.modules.ai.service;

import group16.webapp.modules.ai.dto.PartOfDay;
import group16.webapp.modules.availability.api.CalendarApi.AgendaItem;
import group16.webapp.modules.task.api.TaskPriority;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;

/**
 * Vietnamese sentence templates of the DATA answers (TV1 2026-12-03: answers from personal data are written by the
 * backend, never by the AI). Pure formatting in the account time zone; no data access.
 */
final class AssistantReplies {

    static final String NO_RULES = "Bạn chưa khai báo giờ rảnh nên mình chưa xác định được lúc bạn rảnh. "
            + "Hãy thêm ở Cài đặt › Quy tắc thời gian rảnh hàng tuần rồi hỏi lại nhé.";
    static final String RANKING_REASON = "Lý do: mình xếp theo mức ưu tiên trước, rồi đến hạn gần hơn, rồi việc cần ít "
            + "thời gian hơn, giống cách PlanWise xếp lịch.";
    static final String FREE_TIME_SOURCE = "Mình tính theo giờ rảnh bạn đã khai báo, trừ sự kiện cố định, sự kiện nhóm "
            + "đã nhận và các phiên đã xác nhận.";

    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");
    private static final DateTimeFormatter DAY_MONTH = DateTimeFormatter.ofPattern("dd/MM");
    private static final DateTimeFormatter DAY_MONTH_YEAR = DateTimeFormatter.ofPattern("dd/MM/yyyy");

    private final ZoneId zone;
    private final LocalDate today;

    AssistantReplies(ZoneId zone, LocalDate today) {
        this.zone = zone;
        this.today = today;
    }

    /** "hôm nay (Thứ Năm 03/12)", "ngày mai (…)", "hôm qua (…)" or "Thứ Hai 07/12". */
    String day(LocalDate date) {
        String plain = weekday(date.getDayOfWeek()) + " " + date.format(
                date.getYear() == today.getYear() ? DAY_MONTH : DAY_MONTH_YEAR);
        if (date.equals(today)) {
            return "hôm nay (" + plain + ")";
        }
        if (date.equals(today.plusDays(1))) {
            return "ngày mai (" + plain + ")";
        }
        if (date.equals(today.minusDays(1))) {
            return "hôm qua (" + plain + ")";
        }
        return plain;
    }

    /** "buổi tối ngày mai (Thứ Sáu 04/12)" or the day alone. */
    String window(LocalDate date, PartOfDay part) {
        return part == null ? day(date) : partName(part) + " " + day(date);
    }

    /** "HH:mm" on {@code date}, otherwise "dd/MM HH:mm". */
    String time(Instant instant, LocalDate date) {
        ZonedDateTime local = instant.atZone(zone);
        return local.toLocalDate().equals(date) ? local.format(TIME) : local.format(DAY_MONTH) + " " + local.format(TIME);
    }

    String range(Instant start, Instant end, LocalDate date) {
        return time(start, date) + "–" + time(end, date);
    }

    String agendaLine(AgendaItem item, LocalDate date) {
        String kind = switch (item.kind()) {
            case FIXED_EVENT -> "sự kiện cố định";
            case GROUP_EVENT -> "sự kiện nhóm";
            case SESSION -> item.completed() ? "phiên làm việc, đã hoàn thành" : "phiên làm việc";
        };
        return "• " + range(item.startAt(), item.endAt(), date) + " · " + item.title() + " (" + kind + ")";
    }

    /** "hạn 23:59 hôm nay", "hạn 17:00 05/12", "đã quá hạn (17:00 02/12)" or "không có hạn". */
    String deadline(Instant deadline, Instant now) {
        if (deadline == null) {
            return "không có hạn";
        }
        LocalDate date = deadline.atZone(zone).toLocalDate();
        String when = deadline.atZone(zone).format(TIME) + " " + relativeDay(date);
        return deadline.isAfter(now) ? "hạn " + when : "đã quá hạn (" + when + ")";
    }

    static String priority(TaskPriority priority) {
        if (priority == null) {
            return "chưa đặt";
        }
        return switch (priority) {
            case LOW -> "Thấp";
            case MEDIUM -> "Trung bình";
            case HIGH -> "Cao";
            case URGENT -> "Khẩn cấp";
        };
    }

    /** "45 phút", "2 giờ", "1 giờ 30 phút". */
    static String minutes(int minutes) {
        int hours = minutes / 60;
        int rest = minutes % 60;
        if (hours == 0) {
            return rest + " phút";
        }
        return rest == 0 ? hours + " giờ" : hours + " giờ " + rest + " phút";
    }

    static String capitalize(String text) {
        return text.isEmpty() ? text : Character.toUpperCase(text.charAt(0)) + text.substring(1);
    }

    private String relativeDay(LocalDate date) {
        if (date.equals(today)) {
            return "hôm nay";
        }
        if (date.equals(today.plusDays(1))) {
            return "ngày mai";
        }
        return date.format(date.getYear() == today.getYear() ? DAY_MONTH : DAY_MONTH_YEAR);
    }

    private static String partName(PartOfDay part) {
        return switch (part) {
            case MORNING -> "buổi sáng";
            case AFTERNOON -> "buổi chiều";
            case EVENING -> "buổi tối";
        };
    }

    private static String weekday(DayOfWeek day) {
        return switch (day) {
            case MONDAY -> "Thứ Hai";
            case TUESDAY -> "Thứ Ba";
            case WEDNESDAY -> "Thứ Tư";
            case THURSDAY -> "Thứ Năm";
            case FRIDAY -> "Thứ Sáu";
            case SATURDAY -> "Thứ Bảy";
            case SUNDAY -> "Chủ Nhật";
        };
    }
}
