package group16.webapp.modules.group.dto;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/**
 * Common-time lookup result. Only the display timezone, member ids, exact instants (half-open
 * {@code [startAt, endAt)}) and a public status per member: never titles, notes, busy reasons or session details.
 *
 * <p>{@code exactResults} has one entry per date of the range when a preferred time was sent (7 per page, ordered by
 * distance from the preferred date, then available count, then date). {@code alternativeClusters} groups nearby
 * 15-minute starts with the same available members (5 per page, the clusters that satisfy every required participant
 * first).
 */
public record CommonTimesResponse(
        String timezone,
        int participantCount,
        int exactTotal,
        int alternativeTotal,
        int exactPage,
        int alternativePage,
        List<ExactResult> exactResults,
        List<AlternativeCluster> alternativeClusters
) {

    /**
     * The preferred local time on one date. {@code availableCount} and {@code satisfiesRequired} are those of the best
     * occurrence (0 and false without one). {@code occurrences} is empty for NONEXISTENT and EXCEEDS_RANGE, has two
     * entries for a repeated local time (AMBIGUOUS), otherwise one.
     */
    public record ExactResult(
            LocalDate date,
            String localTime,
            TimeStatus timeStatus,
            int availableCount,
            boolean satisfiesRequired,
            List<Occurrence> occurrences
    ) {
    }

    /** One real instant of the preferred local time. {@code utcOffset} such as {@code -04:00} tells repeated hours apart. */
    public record Occurrence(
            OccurrenceKind occurrence,
            String utcOffset,
            Instant startAt,
            Instant endAt,
            int availableCount,
            boolean satisfiesRequired,
            List<ParticipantStatus> participants
    ) {
    }

    /** {@code startAt}/{@code endAt} are the time of the cluster closest to the preferred time (or the earliest). */
    public record AlternativeCluster(
            Instant startAt,
            Instant endAt,
            int availableCount,
            boolean satisfiesRequired,
            List<ParticipantStatus> participants,
            List<ClusterTime> times
    ) {
    }

    public record ClusterTime(Instant startAt, Instant endAt, String utcOffset) {
    }

    public record ParticipantStatus(Long userId, Status status) {
    }

    /** Public status only; a private reason (busy, no rule, outside hours) is never exposed. */
    public enum Status {
        AVAILABLE,
        UNCONFIRMED
    }

    /** VALID: one real time. NONEXISTENT: skipped by a DST gap. AMBIGUOUS: repeated by a DST fall-back. EXCEEDS_RANGE: ends after the range. */
    public enum TimeStatus {
        VALID,
        NONEXISTENT,
        AMBIGUOUS,
        EXCEEDS_RANGE
    }

    public enum OccurrenceKind {
        FIRST,
        SECOND
    }
}
