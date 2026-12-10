package group16.webapp.modules.schedule.engine;

import group16.webapp.modules.availability.api.TimeRange;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** Computes free time slots by subtracting busy intervals from available intervals (half-open [start, end)). */
public final class SlotCalculator {

    private SlotCalculator() {}

    public static List<TimeRange> subtractBusy(List<TimeRange> available, List<TimeRange> busy) {
        if (available == null || available.isEmpty()) return List.of();
        List<TimeRange> normalizedAvail = mergeOverlapping(available);
        List<TimeRange> normalizedBusy = busy == null ? List.of() : mergeOverlapping(busy);

        List<TimeRange> free = new ArrayList<>();
        for (TimeRange av : normalizedAvail) {
            Instant cursor = av.start();
            for (TimeRange b : normalizedBusy) {
                if (!b.end().isAfter(cursor)) continue;
                if (!b.start().isBefore(av.end())) break;
                if (b.start().isAfter(cursor)) {
                    free.add(new TimeRange(cursor, b.start()));
                }
                if (b.end().isAfter(cursor)) {
                    cursor = b.end();
                }
            }
            if (cursor.isBefore(av.end())) {
                free.add(new TimeRange(cursor, av.end()));
            }
        }
        return free;
    }

    public static List<TimeRange> mergeOverlapping(List<TimeRange> intervals) {
        List<TimeRange> valid = intervals.stream()
                .filter(r -> r != null && r.start() != null && r.end() != null && r.start().isBefore(r.end()))
                .sorted(Comparator.comparing(TimeRange::start).thenComparing(TimeRange::end))
                .toList();
        if (valid.isEmpty()) return List.of();

        List<TimeRange> merged = new ArrayList<>();
        TimeRange current = valid.get(0);
        for (int i = 1; i < valid.size(); i++) {
            TimeRange next = valid.get(i);
            if (!next.start().isAfter(current.end())) {
                Instant maxEnd = next.end().isAfter(current.end()) ? next.end() : current.end();
                current = new TimeRange(current.start(), maxEnd);
            } else {
                merged.add(current);
                current = next;
            }
        }
        merged.add(current);
        return merged;
    }

    public static boolean isContainedWithin(TimeRange target, List<TimeRange> containers) {
        for (TimeRange c : mergeOverlapping(containers)) {
            if (!target.start().isBefore(c.start()) && !target.end().isAfter(c.end())) {
                return true;
            }
        }
        return false;
    }

    public static boolean overlapsAny(TimeRange target, List<TimeRange> others) {
        for (TimeRange o : others) {
            if (target.start().isBefore(o.end()) && o.start().isBefore(target.end())) {
                return true;
            }
        }
        return false;
    }

    /**
     * HC-04: {@code [start, end)} is non-empty and stays within one calendar day of {@code zone}. Half-open, so a
     * range ending exactly at the next local midnight is still the same day. DST-safe via {@code atStartOfDay}.
     */
    public static boolean isWithinOneLocalDay(Instant start, Instant end, ZoneId zone) {
        if (!start.isBefore(end)) return false;
        return !end.isAfter(nextLocalMidnight(start, zone));
    }

    /**
     * Splits {@code range} at every local midnight of {@code zone}, so each piece satisfies
     * {@link #isWithinOneLocalDay} (same day boundary as edit/confirm). Do not merge the pieces again: merging
     * joins adjacent ranges and would undo the split.
     */
    public static List<TimeRange> splitAtLocalMidnights(TimeRange range, ZoneId zone) {
        List<TimeRange> pieces = new ArrayList<>();
        Instant cursor = range.start();
        while (cursor.isBefore(range.end())) {
            Instant midnight = nextLocalMidnight(cursor, zone);
            Instant pieceEnd = midnight.isBefore(range.end()) ? midnight : range.end();
            pieces.add(new TimeRange(cursor, pieceEnd));
            cursor = pieceEnd;
        }
        return pieces;
    }

    /**
     * The first instant at or after {@code instant} whose local wall-clock time in {@code zone} is a whole multiple of
     * {@code gridMinutes} past local midnight, with no seconds (SCH-RND). An instant already on the grid is returned
     * unchanged. Computed on the local time, so offsets like +05:45 and DST days keep a readable local start; the
     * step is added as elapsed time, so the result is never before {@code instant}.
     */
    public static Instant ceilToLocalGrid(Instant instant, ZoneId zone, int gridMinutes) {
        if (gridMinutes <= 0) throw new IllegalArgumentException("gridMinutes must be positive");
        ZonedDateTime local = instant.atZone(zone);
        ZonedDateTime minute = local.truncatedTo(ChronoUnit.MINUTES);
        if (minute.isBefore(local)) {
            minute = minute.plusMinutes(1);
        }
        int minuteOfDay = minute.getHour() * 60 + minute.getMinute();
        int remainder = minuteOfDay % gridMinutes;
        if (remainder != 0) {
            minute = minute.plusMinutes(gridMinutes - remainder);
        }
        return minute.toInstant();
    }

    /** Start of the next local day; for zones that skip 00:00 this is the first valid instant of that day. */
    private static Instant nextLocalMidnight(Instant instant, ZoneId zone) {
        return instant.atZone(zone).toLocalDate().plusDays(1).atStartOfDay(zone).toInstant();
    }

    public static int minutesBetween(Instant start, Instant end) {
        return (int) Duration.between(start, end).toMinutes();
    }
}
