package group16.webapp.modules.reminder.service;

import group16.webapp.modules.notification.api.NotificationType;

/**
 * The identity of one reminder: {@code TYPE:REFERENCE_TYPE:REFERENCE_ID:r<deadlineRevision>}, unique per recipient
 * in {@code notifications} (V16). The reference is the Task for a personal task and the Assignment for a group
 * task, so a new assignee, or the same person assigned again, is a new reminder. The candidate query builds the same
 * string in SQL; keep them identical.
 */
final class ReminderEventKeys {

    static final String PERSONAL_REFERENCE = "TASK";
    static final String GROUP_REFERENCE = "TASK_ASSIGNMENT";

    private ReminderEventKeys() {
    }

    static String key(NotificationType type, String referenceType, long referenceId, int deadlineRevision) {
        return type.name() + ":" + referenceType + ":" + referenceId + ":r" + deadlineRevision;
    }
}
