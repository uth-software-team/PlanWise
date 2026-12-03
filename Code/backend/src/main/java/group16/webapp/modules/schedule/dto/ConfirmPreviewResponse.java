package group16.webapp.modules.schedule.dto;

import group16.webapp.common.dto.ConflictErrorDto;
import group16.webapp.modules.schedule.dto.ProposalBatchResponse.ProposedSession;
import group16.webapp.modules.schedule.dto.ProposalBatchResponse.ReplacedSession;

import java.util.List;

/**
 * What a Confirm of the same request would do (E2), computed without locks and without writing. {@code valid} is false
 * when {@code conflicts} (the same items a 409 CONSTRAINT_VIOLATION would carry) is not empty. {@code replacements}
 * shows each committed session as old time to new time; {@code unselected} are the draft sessions that would be
 * cancelled (NOT_SELECTED) and whose task time stays unscheduled.
 */
public record ConfirmPreviewResponse(
        Long proposalId,
        int version,
        boolean valid,
        List<ProposedSession> selected,
        List<ReplacedSession> replacements,
        List<ProposedSession> unselected,
        List<ConflictErrorDto> conflicts
) {
}
