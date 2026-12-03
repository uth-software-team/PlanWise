package group16.webapp.modules.ai.dto;

/**
 * Topic of an assistant turn. TODAY, PRIORITY and FREE_TIME are answered from the caller's data (DATA answers);
 * ADVICE and TASK_DRAFT come from the AI (ADVICE answers).
 */
public enum AssistantTopic {
    TODAY,
    PRIORITY,
    FREE_TIME,
    ADVICE,
    TASK_DRAFT;

    /** Topics whose answers are DATA answers. */
    public boolean isData() {
        return this == TODAY || this == PRIORITY || this == FREE_TIME;
    }
}
