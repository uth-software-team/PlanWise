package group16.webapp.modules.availability.dto;

import java.time.Instant;
import java.util.List;

/**
 * Preview of a personal event before it is saved (E1): the first occurrences the series would generate, each with the
 * {@code occurrenceKey} that scoped edit/delete use. Nothing is written. {@code droppedExceptions} is what an edit of
 * an existing series would lose (single-occurrence changes that no longer match the new rule).
 */
public record FixedEventPreviewResponse(
        List<PreviewOccurrence> occurrences,
        boolean truncated,
        int droppedExceptions
) {
    public record PreviewOccurrence(String occurrenceKey, Instant startAt, Instant endAt) {
    }
}
