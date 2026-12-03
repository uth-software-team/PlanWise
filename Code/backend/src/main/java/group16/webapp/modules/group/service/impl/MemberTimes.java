package group16.webapp.modules.group.service.impl;

import group16.webapp.modules.availability.api.TimeRange;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * One member's busy and declared ranges for a whole search, loaded once. Ranges are clipped, sorted and merged
 * (overlapping or adjacent), so an availability check is two binary searches on half-open {@code [start, end)}
 * values: BUSY if any part of the slot overlaps busy time, otherwise AVAILABLE only when an active rule exists and
 * one declared range holds the whole slot.
 */
final class MemberTimes {

    private final boolean hasActiveRule;
    private final long[] busyStart;
    private final long[] busyEnd;
    private final long[] declaredStart;
    private final long[] declaredEnd;

    MemberTimes(boolean hasActiveRule, List<TimeRange> busy, List<TimeRange> declared) {
        this.hasActiveRule = hasActiveRule;
        this.busyStart = starts(busy);
        this.busyEnd = ends(busy);
        this.declaredStart = starts(declared);
        this.declaredEnd = ends(declared);
    }

    /** True when the whole slot {@code [s, e)} is free of busy time and inside the declared hours. */
    boolean isAvailable(long s, long e) {
        int i = firstGreater(busyEnd, s);
        if (i < busyEnd.length && busyStart[i] < e) {
            return false;
        }
        if (!hasActiveRule) {
            return false;
        }
        int j = lastLessOrEqual(declaredStart, s);
        return j >= 0 && declaredEnd[j] >= e;
    }

    static long key(Instant instant) {
        return instant.getEpochSecond() * 1_000_000_000L + instant.getNano();
    }

    /** Clips to {@code [start, end)}, drops empty ranges, sorts and merges overlapping or adjacent ranges. */
    static List<TimeRange> merge(List<TimeRange> ranges, Instant start, Instant end) {
        List<TimeRange> sorted = ranges.stream()
                .map(r -> new TimeRange(max(r.start(), start), min(r.end(), end)))
                .filter(r -> r.start().isBefore(r.end()))
                .sorted(Comparator.comparing(TimeRange::start))
                .toList();
        List<TimeRange> merged = new ArrayList<>();
        for (TimeRange r : sorted) {
            int last = merged.size() - 1;
            if (last >= 0 && !r.start().isAfter(merged.get(last).end())) {
                merged.set(last, new TimeRange(merged.get(last).start(), max(merged.get(last).end(), r.end())));
            } else {
                merged.add(r);
            }
        }
        return merged;
    }

    private static long[] starts(List<TimeRange> ranges) {
        return ranges.stream().mapToLong(r -> key(r.start())).toArray();
    }

    private static long[] ends(List<TimeRange> ranges) {
        return ranges.stream().mapToLong(r -> key(r.end())).toArray();
    }

    /** First index whose value is greater than {@code x} (array length when none). */
    private static int firstGreater(long[] sorted, long x) {
        int lo = 0;
        int hi = sorted.length;
        while (lo < hi) {
            int mid = (lo + hi) >>> 1;
            if (sorted[mid] > x) {
                hi = mid;
            } else {
                lo = mid + 1;
            }
        }
        return lo;
    }

    /** Last index whose value is at most {@code x} (-1 when none). */
    private static int lastLessOrEqual(long[] sorted, long x) {
        return firstGreater(sorted, x) - 1;
    }

    private static Instant max(Instant a, Instant b) {
        return a.isAfter(b) ? a : b;
    }

    private static Instant min(Instant a, Instant b) {
        return a.isBefore(b) ? a : b;
    }
}
