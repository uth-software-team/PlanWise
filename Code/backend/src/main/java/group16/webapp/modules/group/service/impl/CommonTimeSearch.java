package group16.webapp.modules.group.service.impl;

import group16.webapp.modules.group.dto.CommonTimesResponse;
import group16.webapp.modules.group.dto.CommonTimesResponse.AlternativeCluster;
import group16.webapp.modules.group.dto.CommonTimesResponse.ClusterTime;
import group16.webapp.modules.group.dto.CommonTimesResponse.ExactResult;
import group16.webapp.modules.group.dto.CommonTimesResponse.Occurrence;
import group16.webapp.modules.group.dto.CommonTimesResponse.OccurrenceKind;
import group16.webapp.modules.group.dto.CommonTimesResponse.ParticipantStatus;
import group16.webapp.modules.group.dto.CommonTimesResponse.Status;
import group16.webapp.modules.group.dto.CommonTimesResponse.TimeStatus;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;

/**
 * The common-time search over already loaded {@link MemberTimes} (no repository or API calls). Exact checks use the
 * preferred local time as given on every date; alternatives step by 15 minutes on instants. Everything is
 * deterministic: every ordering ends with the start instant and the sorted ids of the available members.
 */
final class CommonTimeSearch {

    static final int STEP_MINUTES = 15;
    static final int EXACT_PAGE_SIZE = 7;
    static final int ALTERNATIVE_PAGE_SIZE = 5;

    /** A local daily window {@code [start, end)} that does not cross midnight. */
    record Window(LocalTime start, LocalTime end) {
    }

    record Query(
            ZoneId zone,
            LocalDate startDate,
            LocalDate endDate,
            Duration duration,
            List<Long> participants,
            List<Long> required,
            List<Window> windows,
            LocalTime preferredTime,
            LocalDate preferredDate,
            boolean includeOutsideWindows,
            int exactPage,
            int alternativePage
    ) {
    }

    private final Query q;
    private final List<MemberTimes> members;
    private final boolean[] requiredFlag;
    private final Instant windowEnd;
    private final LocalDate anchor;

    private CommonTimeSearch(Query q, List<MemberTimes> members, Instant windowEnd) {
        this.q = q;
        this.members = members;
        this.windowEnd = windowEnd;
        this.anchor = q.preferredDate() != null ? q.preferredDate() : q.startDate();
        this.requiredFlag = new boolean[q.participants().size()];
        for (int i = 0; i < requiredFlag.length; i++) {
            requiredFlag[i] = q.required().contains(q.participants().get(i));
        }
    }

    /** {@code members} has the same order as {@code query.participants()}. */
    static CommonTimesResponse run(Query query, List<MemberTimes> members, Instant windowEnd) {
        return new CommonTimeSearch(query, members, windowEnd).search();
    }

    private CommonTimesResponse search() {
        List<ExactResult> exact = exactResults();
        List<Instant> exactStarts = new ArrayList<>();
        for (ExactResult result : exact) {
            result.occurrences().forEach(o -> exactStarts.add(o.startAt()));
        }
        List<Cluster> clusters = clusters(exactStarts);

        exact.sort(Comparator.comparingLong((ExactResult r) -> Math.abs(ChronoUnit.DAYS.between(anchor, r.date())))
                .thenComparing(Comparator.comparingInt(ExactResult::availableCount).reversed())
                .thenComparing(ExactResult::date));
        clusters.sort(clusterOrder());

        return new CommonTimesResponse(q.zone().getId(), q.participants().size(), exact.size(), clusters.size(),
                q.exactPage(), q.alternativePage(),
                page(exact, q.exactPage(), EXACT_PAGE_SIZE),
                page(clusters, q.alternativePage(), ALTERNATIVE_PAGE_SIZE).stream()
                        .map(this::toResponse).toList());
    }

    // ---------- exact ----------

    private List<ExactResult> exactResults() {
        List<ExactResult> results = new ArrayList<>();
        if (q.preferredTime() == null) {
            return results;
        }
        String localTime = q.preferredTime().toString();
        for (LocalDate date = q.startDate(); !date.isAfter(q.endDate()); date = date.plusDays(1)) {
            LocalDateTime local = date.atTime(q.preferredTime());
            List<ZoneOffset> offsets = q.zone().getRules().getValidOffsets(local);
            if (offsets.isEmpty()) {
                results.add(new ExactResult(date, localTime, TimeStatus.NONEXISTENT, 0, false, List.of()));
                continue;
            }
            List<Instant> starts = offsets.stream().map(local::toInstant).sorted().toList();
            List<Occurrence> occurrences = new ArrayList<>();
            for (int k = 0; k < starts.size(); k++) {
                Instant start = starts.get(k);
                Instant end = start.plus(q.duration());
                if (end.isAfter(windowEnd)) {
                    continue;
                }
                boolean[] available = availability(start, end);
                occurrences.add(new Occurrence(k == 0 ? OccurrenceKind.FIRST : OccurrenceKind.SECOND,
                        offsetText(q.zone().getRules().getOffset(start)), start, end, count(available),
                        satisfies(available), statuses(available)));
            }
            if (occurrences.isEmpty()) {
                results.add(new ExactResult(date, localTime, TimeStatus.EXCEEDS_RANGE, 0, false, List.of()));
                continue;
            }
            Occurrence best = occurrences.stream()
                    .max(Comparator.comparing(Occurrence::satisfiesRequired)
                            .thenComparingInt(Occurrence::availableCount)
                            .thenComparing(Comparator.comparing(Occurrence::startAt).reversed()))
                    .orElseThrow();
            results.add(new ExactResult(date, localTime,
                    offsets.size() == 2 ? TimeStatus.AMBIGUOUS : TimeStatus.VALID,
                    best.availableCount(), best.satisfiesRequired(), List.copyOf(occurrences)));
        }
        return results;
    }

    // ---------- alternatives ----------

    /** A run of consecutive 15-minute starts on one date with the same available members. */
    private static final class Cluster {
        final LocalDate date;
        final boolean[] available;
        final List<Instant> starts = new ArrayList<>();
        boolean satisfies;
        int count;
        long dateDistance;
        long timeDistance;
        Instant best;
        long[] availableIds;

        Cluster(LocalDate date, boolean[] available) {
            this.date = date;
            this.available = available;
        }
    }

    private List<Cluster> clusters(List<Instant> exactStarts) {
        List<Cluster> clusters = new ArrayList<>();
        boolean singleDay = q.startDate().equals(q.endDate());
        Duration step = Duration.ofMinutes(STEP_MINUTES);
        boolean restrict = !q.includeOutsideWindows() && !q.windows().isEmpty();
        for (LocalDate date = q.startDate(); !date.isAfter(q.endDate()); date = date.plusDays(1)) {
            Instant dayStart = date.atStartOfDay(q.zone()).toInstant();
            Instant dayEnd = date.plusDays(1).atStartOfDay(q.zone()).toInstant();
            Instant limit = singleDay ? dayEnd : windowEnd;
            Cluster current = null;
            Instant previous = null;
            for (Instant s = dayStart; s.isBefore(dayEnd); s = s.plus(step)) {
                Instant e = s.plus(q.duration());
                if (e.isAfter(limit)) {
                    break;
                }
                if (restrict && !insideWindow(s, e) || exactStarts.contains(s)) {
                    continue;
                }
                boolean[] available = availability(s, e);
                if (count(available) == 0) {
                    continue;
                }
                boolean continues = current != null && s.equals(previous.plus(step))
                        && Arrays.equals(available, current.available);
                if (!continues) {
                    current = new Cluster(date, available);
                    clusters.add(current);
                }
                current.starts.add(s);
                previous = s;
            }
        }
        for (Cluster cluster : clusters) {
            finish(cluster);
        }
        return clusters;
    }

    private boolean insideWindow(Instant s, Instant e) {
        ZonedDateTime zs = s.atZone(q.zone());
        ZonedDateTime ze = e.atZone(q.zone());
        if (!zs.toLocalDate().equals(ze.toLocalDate())) {
            return false;
        }
        LocalTime from = zs.toLocalTime();
        LocalTime to = ze.toLocalTime();
        return q.windows().stream().anyMatch(w -> !from.isBefore(w.start()) && !to.isAfter(w.end()));
    }

    private void finish(Cluster cluster) {
        cluster.count = count(cluster.available);
        cluster.satisfies = satisfies(cluster.available);
        cluster.dateDistance = Math.abs(ChronoUnit.DAYS.between(anchor, cluster.date));
        Instant best = cluster.starts.getFirst();
        long bestDistance = Long.MAX_VALUE;
        for (Instant s : cluster.starts) {
            long distance = timeDistance(s);
            if (distance < bestDistance) {
                best = s;
                bestDistance = distance;
            }
        }
        cluster.best = best;
        cluster.timeDistance = q.preferredTime() == null ? 0 : bestDistance;
        cluster.availableIds = new long[cluster.count];
        int n = 0;
        for (int i = 0; i < cluster.available.length; i++) {
            if (cluster.available[i]) {
                cluster.availableIds[n++] = q.participants().get(i);
            }
        }
        Arrays.sort(cluster.availableIds);
    }

    /** Seconds between the local time of day of {@code start} and the preferred time (0 without a preferred time). */
    private long timeDistance(Instant start) {
        if (q.preferredTime() == null) {
            return 0;
        }
        return Math.abs(start.atZone(q.zone()).toLocalTime().toSecondOfDay() - q.preferredTime().toSecondOfDay());
    }

    /**
     * The clusters that satisfy every required participant first; inside a group: with a preferred time, one day: time
     * distance, then available count; several days: date distance, time distance, then available count. Without a
     * preferred time: available count, then date distance, then start. Ties: start, then the available member ids.
     */
    private Comparator<Cluster> clusterOrder() {
        boolean singleDay = q.startDate().equals(q.endDate());
        Comparator<Cluster> byCount = Comparator.comparingInt((Cluster c) -> c.count).reversed();
        Comparator<Cluster> byDate = Comparator.comparingLong(c -> c.dateDistance);
        Comparator<Cluster> byTime = Comparator.comparingLong(c -> c.timeDistance);
        Comparator<Cluster> ranking;
        if (q.preferredTime() == null) {
            ranking = byCount.thenComparing(byDate);
        } else if (singleDay) {
            ranking = byTime.thenComparing(byCount);
        } else {
            ranking = byDate.thenComparing(byTime).thenComparing(byCount);
        }
        return Comparator.comparing((Cluster c) -> !c.satisfies)
                .thenComparing(ranking)
                .thenComparing(c -> c.best)
                .thenComparing((a, b) -> Arrays.compare(a.availableIds, b.availableIds));
    }

    private AlternativeCluster toResponse(Cluster cluster) {
        List<ClusterTime> times = cluster.starts.stream()
                .map(s -> new ClusterTime(s, s.plus(q.duration()), offsetText(q.zone().getRules().getOffset(s))))
                .toList();
        return new AlternativeCluster(cluster.best, cluster.best.plus(q.duration()), cluster.count, cluster.satisfies,
                statuses(cluster.available), times);
    }

    // ---------- shared ----------

    private boolean[] availability(Instant start, Instant end) {
        long s = MemberTimes.key(start);
        long e = MemberTimes.key(end);
        boolean[] available = new boolean[members.size()];
        for (int i = 0; i < available.length; i++) {
            available[i] = members.get(i).isAvailable(s, e);
        }
        return available;
    }

    private static int count(boolean[] available) {
        int n = 0;
        for (boolean a : available) {
            if (a) {
                n++;
            }
        }
        return n;
    }

    /** True when every required participant is available (also when none is required). */
    private boolean satisfies(boolean[] available) {
        for (int i = 0; i < available.length; i++) {
            if (requiredFlag[i] && !available[i]) {
                return false;
            }
        }
        return true;
    }

    private List<ParticipantStatus> statuses(boolean[] available) {
        List<ParticipantStatus> statuses = new ArrayList<>(available.length);
        for (int i = 0; i < available.length; i++) {
            statuses.add(new ParticipantStatus(q.participants().get(i),
                    available[i] ? Status.AVAILABLE : Status.UNCONFIRMED));
        }
        return List.copyOf(statuses);
    }

    private static <T> List<T> page(List<T> all, int page, int size) {
        long from = (long) page * size;
        if (from >= all.size()) {
            return List.of();
        }
        return List.copyOf(all.subList((int) from, (int) Math.min(all.size(), from + size)));
    }

    /** {@code +07:00}, {@code -04:00}, {@code +00:00}. */
    static String offsetText(ZoneOffset offset) {
        int total = offset.getTotalSeconds();
        char sign = total < 0 ? '-' : '+';
        int abs = Math.abs(total);
        return String.format("%c%02d:%02d", sign, abs / 3600, (abs % 3600) / 60);
    }
}
