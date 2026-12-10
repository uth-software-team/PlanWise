package group16.webapp.modules.auth.api;

import java.time.LocalTime;

/**
 * Public, non-sensitive view of a user for other modules (never contains the password hash).
 * {@code planningStart}/{@code planningEnd} are the user's daily planning window (local time, start before end);
 * null in both means "no limit" (only views built without the window, e.g. test doubles).
 */
public record UserSummary(Long id, String email, String fullName, String timezone, boolean active,
                          LocalTime planningStart, LocalTime planningEnd) {

    /** A view without a planning window (no limit). */
    public UserSummary(Long id, String email, String fullName, String timezone, boolean active) {
        this(id, email, fullName, timezone, active, null, null);
    }
}
