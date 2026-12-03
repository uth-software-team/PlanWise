package group16.webapp.modules.availability.service;

import group16.webapp.modules.availability.api.RecurrenceType;
import group16.webapp.modules.availability.entity.FixedEventEntity;

import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeSet;

/**
 * The one occurrence expansion of personal events (E1): Calendar, Common Time busy time and scheduling inputs all
 * read occurrences from here (through {@link FixedEventService}), so they can never disagree.
 *
 * <p>Rules (approved): a CUSTOM series keeps the local wall-clock time of its first occurrence in its own zone;
 * a day a month does not have and a local time that does not exist (DST gap) skip that occurrence; a local time that
 * exists twice (DST overlap) uses the first, and the occurrence key carries the UTC offset; {@code until} is inclusive;
 * {@code count} counts generated occurrences (skipped ones are not generated, removed ones still count, so removing
 * one adds no make-up); expansion never leaves the requested window except to count a COUNT series from its start.
 * ONCE and WEEKLY rows keep their pre-V22 behaviour (zone = the row's zone, else the owner's current zone).
 */
final class FixedEventExpander {

    /** Hard stop for one expansion (a COUNT series is at most 730 occurrences). */
    static final int MAX_OCCURRENCES = 5000;
    private static final int MAX_PERIODS = 100_000;

    private FixedEventExpander() {
    }

    /** An occurrence as the series rule generates it, before exceptions. */
    record Occurrence(Instant originalStart, Instant start, Instant end) {
    }

    static ZoneId zoneOf(FixedEventEntity event, ZoneId ownerZone) {
        return event.getTimeZone() != null ? ZoneId.of(event.getTimeZone()) : ownerZone;
    }

    /** Stable identity of an occurrence: its original start as an offset date-time in the series zone. */
    static String keyOf(Instant originalStart, ZoneId zone) {
        return originalStart.atZone(zone).toOffsetDateTime().toString();
    }

    /** The original start a key names, or null for a malformed key. */
    static Instant parseKey(String key) {
        if (key == null) {
            return null;
        }
        try {
            return OffsetDateTime.parse(key).toInstant();
        } catch (DateTimeParseException e) {
            return null;
        }
    }

    /** Occurrences of the series that overlap the half-open window {@code [ws, we)}. */
    static List<Occurrence> expand(FixedEventEntity event, ZoneId ownerZone, Instant ws, Instant we) {
        ZoneId zone = zoneOf(event, ownerZone);
        return switch (event.getRecurrenceType()) {
            case ONCE -> once(event, zone, ws, we);
            case WEEKLY -> weekly(event, zone, ws, we);
            case CUSTOM -> custom(event, zone, ws, we);
        };
    }

    /** Whether the series generates an occurrence whose original start is exactly {@code originalStart}. */
    static boolean generates(FixedEventEntity event, ZoneId ownerZone, Instant originalStart) {
        return expand(event, ownerZone, originalStart, originalStart.plusMillis(1)).stream()
                .anyMatch(o -> o.originalStart().equals(originalStart));
    }

    /** Number of occurrences the series generates that start before {@code boundary} (exceptions ignored). */
    static int countBefore(FixedEventEntity event, ZoneId ownerZone, Instant boundary) {
        return (int) expand(event, ownerZone, Instant.EPOCH, boundary).stream()
                .filter(o -> o.originalStart().isBefore(boundary)).count();
    }

    // ---------------------------------------------------------------------------------------------------------
    // ONCE / WEEKLY (unchanged behaviour)
    // ---------------------------------------------------------------------------------------------------------

    private static List<Occurrence> once(FixedEventEntity event, ZoneId zone, Instant ws, Instant we) {
        Instant occStart = event.getStartAt();
        Instant occEnd = event.getEndAt();
        if (occStart == null || occEnd == null || !occStart.isBefore(occEnd)) {
            return List.of();
        }
        LocalDate occDate = LocalDate.ofInstant(occStart, zone);
        if (event.getEffectiveFrom() != null && occDate.isBefore(event.getEffectiveFrom())) {
            return List.of();
        }
        if (event.getEffectiveUntil() != null && occDate.isAfter(event.getEffectiveUntil())) {
            return List.of();
        }
        if (occStart.isBefore(we) && occEnd.isAfter(ws)) {
            return List.of(new Occurrence(occStart, occStart, occEnd));
        }
        return List.of();
    }

    private static List<Occurrence> weekly(FixedEventEntity event, ZoneId zone, Instant ws, Instant we) {
        int targetDow = event.getDayOfWeek().intValue();
        // The window is clipped to the series dates first, so an unbounded start (EPOCH) costs nothing.
        LocalDate firstDate = LocalDate.ofInstant(ws, zone);
        LocalDate lastDate = LocalDate.ofInstant(we.minusNanos(1), zone);
        if (event.getEffectiveFrom() != null && event.getEffectiveFrom().isAfter(firstDate)) {
            firstDate = event.getEffectiveFrom();
        }
        if (event.getEffectiveUntil() != null && event.getEffectiveUntil().isBefore(lastDate)) {
            lastDate = event.getEffectiveUntil();
        }
        if (firstDate.isAfter(lastDate)) {
            return List.of();
        }
        LocalDate firstMatch = firstDate.plusDays(Math.floorMod(targetDow - firstDate.getDayOfWeek().getValue(), 7));
        List<Occurrence> results = new ArrayList<>();
        for (LocalDate date = firstMatch; !date.isAfter(lastDate) && results.size() < MAX_OCCURRENCES;
             date = date.plusWeeks(1)) {
            Instant occStart = ZonedDateTime.of(date, event.getStartTime(), zone).toInstant();
            Instant occEnd = ZonedDateTime.of(date, event.getEndTime(), zone).toInstant();
            // SA-22: a startTime inside a DST gap moves forward and can pass endTime; skip that occurrence.
            if (!occStart.isBefore(occEnd)) {
                continue;
            }
            if (occStart.isBefore(we) && occEnd.isAfter(ws)) {
                results.add(new Occurrence(occStart, occStart, occEnd));
            }
        }
        return results;
    }

    // ---------------------------------------------------------------------------------------------------------
    // CUSTOM
    // ---------------------------------------------------------------------------------------------------------

    private static List<Occurrence> custom(FixedEventEntity event, ZoneId zone, Instant ws, Instant we) {
        LocalDateTime firstStart = LocalDateTime.ofInstant(event.getStartAt(), zone);
        LocalDateTime firstEnd = LocalDateTime.ofInstant(event.getEndAt(), zone);
        Duration wall = Duration.between(firstStart, firstEnd);
        LocalTime time = firstStart.toLocalTime();
        LocalDate firstDate = firstStart.toLocalDate();
        int interval = event.getRecInterval();
        String unit = event.getRecUnit();
        boolean counted = "COUNT".equals(event.getRecEndMode());
        int maxCount = counted ? event.getRecCount() : Integer.MAX_VALUE;
        LocalDate untilDate = "UNTIL".equals(event.getRecEndMode()) ? event.getEffectiveUntil() : null;
        LocalDate visibleFrom = event.getEffectiveFrom();

        LocalDate windowFirst = LocalDate.ofInstant(ws, zone).minusDays(2);
        LocalDate windowLast = LocalDate.ofInstant(we, zone).plusDays(1);
        TreeSet<Integer> weekdays = new TreeSet<>();
        if ("WEEK".equals(unit)) {
            for (String part : event.getRecWeekdays().split(",")) {
                weekdays.add(Integer.parseInt(part.trim()));
            }
        }
        LocalDate mondayOfFirst = firstDate.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        YearMonth firstMonth = YearMonth.from(firstDate);

        // A COUNT series is counted from its first occurrence; the others jump straight to the window.
        long period = 0;
        if (!counted && windowFirst.isAfter(firstDate)) {
            long gap = switch (unit) {
                case "DAY" -> ChronoUnit.DAYS.between(firstDate, windowFirst);
                case "WEEK" -> ChronoUnit.WEEKS.between(mondayOfFirst, windowFirst);
                default -> ChronoUnit.MONTHS.between(firstMonth.atDay(1), windowFirst.withDayOfMonth(1));
            };
            period = Math.max(0, gap / interval - 1);
        }

        List<Occurrence> results = new ArrayList<>();
        int generated = 0;
        for (int guard = 0; guard < MAX_PERIODS; guard++, period++) {
            LocalDate periodStart;
            List<LocalDate> dates = new ArrayList<>();
            switch (unit) {
                case "DAY" -> {
                    periodStart = firstDate.plusDays(period * interval);
                    dates.add(periodStart);
                }
                case "WEEK" -> {
                    periodStart = mondayOfFirst.plusWeeks(period * interval);
                    for (int dow : weekdays) {
                        dates.add(periodStart.plusDays(dow - 1));
                    }
                }
                default -> {
                    YearMonth month = firstMonth.plusMonths(period * interval);
                    periodStart = month.atDay(1);
                    LocalDate day = monthDate(event, month);
                    if (day != null) {
                        dates.add(day);
                    }
                }
            }
            if (periodStart.isAfter(windowLast) || (untilDate != null && periodStart.isAfter(untilDate))) {
                break;
            }
            for (LocalDate date : dates) {
                if (date.isBefore(firstDate)) {
                    continue;
                }
                if (untilDate != null && date.isAfter(untilDate)) {
                    return results;
                }
                LocalDateTime localStart = date.atTime(time);
                LocalDateTime localEnd = localStart.plus(wall);
                if (zone.getRules().getValidOffsets(localStart).isEmpty()
                        || zone.getRules().getValidOffsets(localEnd).isEmpty()) {
                    continue; // does not exist on this day (DST gap): skipped, not generated
                }
                if (++generated > maxCount) {
                    return results;
                }
                if (visibleFrom != null && date.isBefore(visibleFrom)) {
                    continue;
                }
                // A time that exists twice (DST overlap) resolves to the first one.
                Instant start = ZonedDateTime.ofLocal(localStart, zone, null).toInstant();
                Instant end = ZonedDateTime.ofLocal(localEnd, zone, null).toInstant();
                if (start.isBefore(we) && end.isAfter(ws) && start.isBefore(end)) {
                    results.add(new Occurrence(start, start, end));
                    if (results.size() >= MAX_OCCURRENCES) {
                        return results;
                    }
                }
            }
        }
        return results;
    }

    /** The date a MONTH series uses in {@code month}, or null when the month does not have it. */
    private static LocalDate monthDate(FixedEventEntity event, YearMonth month) {
        if ("NTH_WEEKDAY".equals(event.getRecMonthMode())) {
            DayOfWeek dow = DayOfWeek.of(event.getRecNthWeekday());
            int nth = event.getRecNth();
            if (nth == -1) {
                return month.atDay(1).with(TemporalAdjusters.lastInMonth(dow));
            }
            LocalDate candidate = month.atDay(1).with(TemporalAdjusters.dayOfWeekInMonth(nth, dow));
            return YearMonth.from(candidate).equals(month) ? candidate : null;
        }
        int day = event.getRecMonthDay();
        return day <= month.lengthOfMonth() ? month.atDay(day) : null;
    }

    static boolean isCustom(FixedEventEntity event) {
        return event.getRecurrenceType() == RecurrenceType.CUSTOM;
    }
}
