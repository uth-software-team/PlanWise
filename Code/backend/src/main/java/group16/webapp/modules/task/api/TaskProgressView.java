package group16.webapp.modules.task.api;

/**
 * Progress of a parent task from its live direct children (D19, Q1, Q2), derived at read time, for other modules
 * (PR-T04 group task reads). {@code percent} = completed / (total - cancelled), rounded down; null when every child is
 * CANCELLED. {@code completionEligible} = no open child and at least one COMPLETED child.
 */
public record TaskProgressView(
        int total,
        int completed,
        int cancelled,
        Integer percent,
        boolean completionEligible
) {
}
