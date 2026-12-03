package group16.webapp.modules.ai.entity;

import group16.webapp.common.entity.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EntityListeners;
import jakarta.persistence.Table;
import org.springframework.data.annotation.CreatedDate;
import org.springframework.data.jpa.domain.support.AuditingEntityListener;

import java.time.Instant;

/**
 * One AI provider call (V9 {@code ai_request_logs}). Metadata only: the prompt is stored as its SHA-256 hash,
 * never as text. Rows are insert-only.
 */
@Entity
@Table(name = "ai_request_logs")
@EntityListeners(AuditingEntityListener.class)
public class AiRequestLog extends BaseEntity {

    /** Task parsing (V9 {@code ck_ai_request_logs_request_type}). */
    public static final String TASK_PARSE = "TASK_PARSE";

    /** One assistant chat turn (allowed by V23). */
    public static final String ASSISTANT_CHAT = "ASSISTANT_CHAT";

    @Column(name = "user_id", nullable = false, updatable = false)
    private Long userId;

    @Column(name = "request_type", nullable = false, updatable = false, length = 32)
    private String requestType;

    @Column(name = "prompt_hash", nullable = false, updatable = false, length = 64)
    private String promptHash;

    @Column(name = "tokens_used", updatable = false)
    private Integer tokensUsed;

    @Column(name = "latency_ms", nullable = false, updatable = false)
    private int latencyMs;

    @Column(name = "success", nullable = false, updatable = false)
    private boolean success;

    @Column(name = "error_code", updatable = false, length = 64)
    private String errorCode;

    @CreatedDate
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected AiRequestLog() {}

    /** {@code errorCode == null} means success (V9 {@code ck_ai_request_logs_outcome}). */
    public AiRequestLog(Long userId, String requestType, String promptHash, Integer tokensUsed, int latencyMs,
                        String errorCode) {
        this.userId = userId;
        this.requestType = requestType;
        this.promptHash = promptHash;
        this.tokensUsed = tokensUsed;
        this.latencyMs = latencyMs;
        this.success = errorCode == null;
        this.errorCode = errorCode;
    }

    public Long getUserId() { return userId; }

    public String getRequestType() { return requestType; }

    public String getPromptHash() { return promptHash; }

    public Integer getTokensUsed() { return tokensUsed; }

    public int getLatencyMs() { return latencyMs; }

    public boolean isSuccess() { return success; }

    public String getErrorCode() { return errorCode; }

    public Instant getCreatedAt() { return createdAt; }
}
