package group16.webapp.modules.ai.service;

import group16.webapp.modules.ai.client.AssistantIntentJsonSchema.Intent;
import group16.webapp.modules.ai.dto.PartOfDay;
import group16.webapp.modules.ai.dto.TaskDraftResponse;

import java.time.LocalDate;

/** The provider's validated answer for one chat turn; absent fields are null. */
record AssistantIntent(Intent intent, String reply, LocalDate date, PartOfDay partOfDay, Integer durationMinutes,
                       TaskDraftResponse draft) {
}
