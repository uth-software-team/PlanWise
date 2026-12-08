package group16.webapp.modules.task.api;

/** Shared task input limits, used by every module that accepts task content (TV1 2026-12-08, audit TGE-10). */
public final class TaskLimits {

    /** Upper bound of {@code estimatedDurationMinutes} (one day); the lower bound is 1 (V4 CHECK). */
    public static final int ESTIMATED_DURATION_MAX_MINUTES = 1440;

    private TaskLimits() {
    }
}
