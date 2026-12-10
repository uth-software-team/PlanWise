package group16.webapp.modules.task.dto;

/** One ancestor of a task (nearest first in {@link TaskResponse#ancestors()}). */
public record TaskAncestorResponse(
        Long id,
        String title
) {
}
