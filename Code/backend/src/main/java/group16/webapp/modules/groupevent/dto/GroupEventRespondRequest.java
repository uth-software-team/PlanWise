package group16.webapp.modules.groupevent.dto;

import jakarta.validation.constraints.NotNull;

/** An invitee's answer. Repeating the same decision changes nothing. */
public record GroupEventRespondRequest(@NotNull Decision decision) {

    public enum Decision {
        ACCEPT,
        DECLINE
    }
}
