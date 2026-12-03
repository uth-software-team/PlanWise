package group16.webapp.modules.ai.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.util.List;

/**
 * One assistant chat turn: the conversation of the open page (latest USER question last, at most
 * {@value AssistantLimits#MESSAGES_MAX} messages and {@value AssistantLimits#TOTAL_TEXT_MAX} code points of text) and
 * the context returned by the previous turn (absent on the first turn). Nothing is stored by the server.
 */
public record AssistantChatRequest(
        @NotNull @Size(min = 1, max = AssistantLimits.MESSAGES_MAX) List<@NotNull @Valid AssistantMessage> messages,
        @Valid AssistantContext context
) {
}
