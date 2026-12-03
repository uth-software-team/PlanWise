package group16.webapp.modules.ai.dto;

/**
 * Size limits of the assistant chat, shared by validation, the provider schema and the frontend copy
 * ({@code features/ai/assistant.ts}). Lengths are Unicode code points. An ADVICE answer is accepted back with the same
 * limit it is issued with, so the longest possible answer can always be sent in the next turn.
 */
public final class AssistantLimits {

    /** One USER message. Same as task parsing. */
    public static final int USER_TEXT_MAX = 1000;

    /** One ADVICE answer, issued and accepted back. */
    public static final int ADVICE_TEXT_MAX = 1500;

    /** Messages per request (history included, latest question last). */
    public static final int MESSAGES_MAX = 20;

    /** Sum of all message texts of one request. */
    public static final int TOTAL_TEXT_MAX = 12000;

    /** Duration a free-time question may ask for, in minutes. */
    public static final int DURATION_MAX_MINUTES = 1440;

    /** Task ids carried in the context. */
    public static final int CONTEXT_TASK_IDS_MAX = 50;

    /** Items listed in one DATA answer (priorities, free slots). */
    public static final int LIST_MAX = 5;

    private AssistantLimits() {
    }
}
