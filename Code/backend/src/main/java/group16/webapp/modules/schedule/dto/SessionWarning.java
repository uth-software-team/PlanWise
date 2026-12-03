package group16.webapp.modules.schedule.dto;

import group16.webapp.common.exception.ConflictCode;

/**
 * An advisory finding of a manual save (E1): the time the user chose is saved exactly as sent, and the finding tells
 * the client what it overlaps or exceeds. {@code code} is one of SESSION_OVERLAP, FIXED_EVENT_OVERLAP (also covers
 * accepted shared group events), OUTSIDE_AVAILABILITY, DEADLINE_EXCEEDED, DURATION_EXCEEDED.
 */
public record SessionWarning(ConflictCode code, String message) {
}
