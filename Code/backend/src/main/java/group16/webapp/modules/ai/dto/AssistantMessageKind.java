package group16.webapp.modules.ai.dto;

/**
 * Kind of an assistant answer. ADVICE: text written by the AI from the conversation only (no PlanWise data), signed
 * by the backend and sent back verbatim. DATA: text written by the backend from the caller's own data; it stays in
 * the browser and is sent back only as its {@link AssistantDataRef} (no text).
 */
public enum AssistantMessageKind {
    ADVICE,
    DATA
}
