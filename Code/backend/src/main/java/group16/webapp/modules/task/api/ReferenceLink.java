package group16.webapp.modules.task.api;

/** One reference link of a task: an absolute http(s) URL and an optional label (WP-5). Order is the list order. */
public record ReferenceLink(String url, String label) {
}
