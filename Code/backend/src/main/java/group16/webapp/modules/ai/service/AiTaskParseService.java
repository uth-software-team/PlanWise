package group16.webapp.modules.ai.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.AiNotConfiguredException;
import group16.webapp.modules.ai.client.AiResponse;
import group16.webapp.modules.ai.client.TaskDraftJsonSchema;
import group16.webapp.modules.ai.dto.TaskDraftResponse;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.ZoneId;
import java.util.HexFormat;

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
 * A failed audit write is logged as a WARN with safe metadata only and never changes the result.
 */
@Service
public class AiTaskParseService {

    /** Audit-only error code: Gemini is not configured, so no provider request was sent. */
    static final String AI_NOT_CONFIGURED = "AI_NOT_CONFIGURED";

    private static final Logger log = LoggerFactory.getLogger(AiTaskParseService.class);

    private final AiClient aiClient;
    private final TaskDraftValidator validator;
    private final AiRequestLogWriter logWriter;
    private final UserApi userApi;
    private final Clock clock;

    @Autowired
    public AiTaskParseService(AiClient aiClient, TaskDraftValidator validator, AiRequestLogWriter logWriter,
                              UserApi userApi) {
        this(aiClient, validator, logWriter, userApi, Clock.systemUTC());
    }

    public AiTaskParseService(AiClient aiClient, TaskDraftValidator validator, AiRequestLogWriter logWriter,
                              UserApi userApi, Clock clock) {
        this.aiClient = aiClient;
        this.validator = validator;
        this.logWriter = logWriter;
        this.userApi = userApi;
        this.clock = clock;
    }

    public TaskDraftResponse parse(Long userId, String text) {
        UserSummary user = userApi.findById(userId)
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
        String prompt = new AiPrompt(text, clock.instant(), zoneOf(user.timezone())).render();
        String promptHash = sha256Hex(text);

        Integer tokensUsed = null;
        String auditErrorCode = ErrorCode.INTERNAL_ERROR.name();
        long started = System.nanoTime();
        try {
            AiResponse response = aiClient.generateJson(prompt, TaskDraftJsonSchema.SCHEMA);
            tokensUsed = response.tokensUsed();
            TaskDraftResponse draft = validator.validate(response.jsonText());
            auditErrorCode = null;
            return draft;
        } catch (AiNotConfiguredException ex) {
            tokensUsed = 0;
            auditErrorCode = AI_NOT_CONFIGURED;
            throw ex;
        } catch (AppException ex) {
            auditErrorCode = ex.getErrorCode().name();
            throw ex;
        } finally {
            writeAudit(userId, promptHash, tokensUsed, elapsedMillis(started), auditErrorCode);
        }
    }

    /** One write attempt; the catch also covers flush/commit failures of the writer's own transaction. */
    private void writeAudit(Long userId, String promptHash, Integer tokensUsed, int latencyMs, String errorCode) {
        try {
            logWriter.record(userId, promptHash, tokensUsed, latencyMs, errorCode);
        } catch (RuntimeException ex) {
            log.warn("AI request log not written: {} (errorCode={}, latencyMs={})",
                    ex.getClass().getSimpleName(), errorCode, latencyMs);
        }
    }

    private static ZoneId zoneOf(String timezone) {
        return ZoneId.of(DateUtils.isValidTimezone(timezone) ? timezone : DateUtils.DEFAULT_TIMEZONE);
    }

    private static int elapsedMillis(long startedNanos) {
        long millis = (System.nanoTime() - startedNanos) / 1_000_000L;
        return (int) Math.min(Math.max(millis, 0L), Integer.MAX_VALUE);
    }

    static String sha256Hex(String text) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 is not available", ex);
        }
    }
}
