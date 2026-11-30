package group16.webapp.common.mail;

import java.util.Objects;

/**
 * One outgoing email. {@code kind} and {@code userId} are for logs only: logs never contain the address, the subject
 * or the body, because bodies carry one-time links.
 */
public record EmailMessage(String kind, Long userId, String to, String subject, String text, String html) {

    public EmailMessage {
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(to, "to");
        Objects.requireNonNull(subject, "subject");
        Objects.requireNonNull(text, "text");
        Objects.requireNonNull(html, "html");
    }

    /** Never prints the address or the body (they may hold a one-time link). */
    @Override
    public String toString() {
        return "EmailMessage[kind=" + kind + ", userId=" + userId + "]";
    }
}
