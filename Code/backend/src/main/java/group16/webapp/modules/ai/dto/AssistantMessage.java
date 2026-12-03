package group16.webapp.modules.ai.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;

/**
 * One message of the conversation sent back by the client.
 * <ul>
 *   <li>USER: {@code text} only (1..{@value AssistantLimits#USER_TEXT_MAX} code points).</li>
 *   <li>ASSISTANT + ADVICE: {@code text}, {@code issuedAt} and {@code signature} exactly as the backend returned them
 *       (at most {@value AssistantLimits#ADVICE_TEXT_MAX} code points). The signature binds the caller, the kind, the
 *       text and the issue time; a changed text, kind or account, or an answer older than 24 h, is 400.</li>
 *   <li>ASSISTANT + DATA: {@code data} only, never {@code text}.</li>
 * </ul>
 */
public record AssistantMessage(
        @NotNull AssistantRole role,
        AssistantMessageKind kind,
        @Schema(maxLength = AssistantLimits.ADVICE_TEXT_MAX) String text,
        Instant issuedAt,
        @Size(max = 128) String signature,
        @Valid AssistantDataRef data
) {
}
