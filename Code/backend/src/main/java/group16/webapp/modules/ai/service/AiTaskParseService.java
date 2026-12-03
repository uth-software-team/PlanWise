package group16.webapp.modules.ai.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.TaskDraftJsonSchema;
import group16.webapp.modules.ai.dto.TaskDraftResponse;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.ZoneId;

/**
 * UC-02: turns free text into an editable task draft. The AI only suggests: this service never writes tasks
 * (the user saves through POST /v1/tasks) and holds no transaction while the provider is called.
 *
 * <p>Order: the caller must be an existing, active account (else 401, no AI call, no audit row); the prompt uses
 * the account's time zone ({@link DateUtils#DEFAULT_TIMEZONE} when missing or invalid). Every {@link AiClient}
 * call is followed by exactly one attempt to write {@code ai_request_logs}:
 * <ul>
 *   <li>valid draft: success, usage as reported (null when unknown);</li>
 *   <li>invalid draft: {@code AI_UNAVAILABLE}, usage kept (it was received before validation);</li>
 *   <li>provider failure: {@code AI_UNAVAILABLE}, usage null;</li>
 *   <li>Gemini not configured: HTTP {@code AI_UNAVAILABLE}, audit {@code AI_NOT_CONFIGURED}, 0 tokens (no request
 *       was sent);</li>
 *   <li>unexpected internal error: audit {@code INTERNAL_ERROR}, usage kept if received; the exception goes to the
 *       global handler (500).</li>
 * </ul>
 * A failed audit write is logged as a WARN with safe metadata only and never changes the result
 * ({@link AiCallAuditor}, shared with the assistant chat).
 */
@Service
public class AiTaskParseService {

    /** Audit-only error code: Gemini is not configured, so no provider request was sent. */
    static final String AI_NOT_CONFIGURED = AiCallAuditor.AI_NOT_CONFIGURED;

    private final AiCallAuditor auditor;
    private final TaskDraftValidator validator;
    private final UserApi userApi;
    private final Clock clock;

    @Autowired
    public AiTaskParseService(AiClient aiClient, TaskDraftValidator validator, AiRequestLogWriter logWriter,
                              UserApi userApi) {
        this(aiClient, validator, logWriter, userApi, Clock.systemUTC());
    }

    public AiTaskParseService(AiClient aiClient, TaskDraftValidator validator, AiRequestLogWriter logWriter,
                              UserApi userApi, Clock clock) {
        this.auditor = new AiCallAuditor(aiClient, logWriter::record);
        this.validator = validator;
        this.userApi = userApi;
        this.clock = clock;
    }

    public TaskDraftResponse parse(Long userId, String text) {
        UserSummary user = userApi.findById(userId)
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
        String prompt = new AiPrompt(text, clock.instant(), zoneOf(user.timezone())).render();
        return auditor.call(userId, sha256Hex(text), prompt, TaskDraftJsonSchema.SCHEMA, validator::validate);
    }

    private static ZoneId zoneOf(String timezone) {
        return ZoneId.of(DateUtils.isValidTimezone(timezone) ? timezone : DateUtils.DEFAULT_TIMEZONE);
    }

    static String sha256Hex(String text) {
        return AiCallAuditor.sha256Hex(text);
    }
}
