package group16.webapp.modules.ai.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.AiNotConfiguredException;
import group16.webapp.modules.ai.client.AiResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;
import java.util.function.Function;

/**
 * One provider call followed by exactly one attempt to write {@code ai_request_logs} (shared by task parsing and the
 * assistant chat). Outcomes:
 * <ul>
 *   <li>valid answer: success, usage as reported (null when unknown);</li>
 *   <li>answer rejected by {@code validator}: its error code ({@code AI_UNAVAILABLE}), usage kept;</li>
 *   <li>provider failure: {@code AI_UNAVAILABLE}, usage null;</li>
 *   <li>Gemini not configured: audit {@code AI_NOT_CONFIGURED}, 0 tokens (no request was sent);</li>
 *   <li>unexpected internal error: audit {@code INTERNAL_ERROR}, usage kept if received; the exception propagates.</li>
 * </ul>
 * A failed audit write is logged as a WARN with safe metadata only and never changes the result. Neither the prompt
 * nor the provider text is ever logged.
 */
final class AiCallAuditor {

    /** Audit-only error code: Gemini is not configured, so no provider request was sent. */
    static final String AI_NOT_CONFIGURED = "AI_NOT_CONFIGURED";

    private static final Logger log = LoggerFactory.getLogger(AiCallAuditor.class);

    /** Writes one audit row of a fixed request type (e.g. {@code AiRequestLogWriter::record}). */
    @FunctionalInterface
    interface AuditRecorder {
        void record(Long userId, String promptHash, Integer tokensUsed, int latencyMs, String errorCode);
    }

    private final AiClient aiClient;
    private final AuditRecorder recorder;

    AiCallAuditor(AiClient aiClient, AuditRecorder recorder) {
        this.aiClient = aiClient;
        this.recorder = recorder;
    }

    <T> T call(Long userId, String promptHash, String prompt, Map<String, Object> schema,
               Function<String, T> validator) {
        Integer tokensUsed = null;
        String auditErrorCode = ErrorCode.INTERNAL_ERROR.name();
        long started = System.nanoTime();
        try {
            AiResponse response = aiClient.generateJson(prompt, schema);
            tokensUsed = response.tokensUsed();
            T result = validator.apply(response.jsonText());
            auditErrorCode = null;
            return result;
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
            recorder.record(userId, promptHash, tokensUsed, latencyMs, errorCode);
        } catch (RuntimeException ex) {
            log.warn("AI request log not written: {} (errorCode={}, latencyMs={})",
                    ex.getClass().getSimpleName(), errorCode, latencyMs);
        }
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
