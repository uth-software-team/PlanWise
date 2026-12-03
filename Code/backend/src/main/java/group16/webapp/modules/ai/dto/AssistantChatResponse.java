package group16.webapp.modules.ai.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;

/**
 * The assistant's answer. {@code kind} ADVICE: {@code reply} comes from the AI, with {@code issuedAt} and
 * {@code signature} to send back with it. {@code kind} DATA: {@code reply} is written by the backend from the
 * caller's own data; send back only {@code data}. {@code context} must be sent with the next turn. {@code taskDraft}
 * is an editable draft: nothing is saved until the user submits POST /v1/tasks.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AssistantChatResponse(
        String reply,
        AssistantMessageKind kind,
        Instant issuedAt,
        String signature,
        AssistantDataRef data,
        AssistantContext context,
        TaskDraftResponse taskDraft
) {
}
