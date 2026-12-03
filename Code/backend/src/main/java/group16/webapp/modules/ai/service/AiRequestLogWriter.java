package group16.webapp.modules.ai.service;

import group16.webapp.modules.ai.entity.AiRequestLog;
import group16.webapp.modules.ai.repository.AiRequestLogRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Writes one {@code ai_request_logs} row in its own transaction ({@code REQUIRES_NEW}), so the row is committed
 * independently of the caller and survives a 503. Exceptions (including flush/commit failures) propagate to the
 * caller, which decides how to handle them.
 */
@Component
public class AiRequestLogWriter {

    private final AiRequestLogRepository repository;

    public AiRequestLogWriter(AiRequestLogRepository repository) {
        this.repository = repository;
    }

    /** @param errorCode {@code null} for a successful call, otherwise the audit error code */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void record(Long userId, String promptHash, Integer tokensUsed, int latencyMs, String errorCode) {
        repository.save(new AiRequestLog(userId, AiRequestLog.TASK_PARSE, promptHash, tokensUsed, latencyMs,
                errorCode));
    }

    /** Same as {@link #record} for one assistant chat turn ({@code ASSISTANT_CHAT}, V23). */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void recordAssistantChat(Long userId, String promptHash, Integer tokensUsed, int latencyMs,
                                    String errorCode) {
        repository.save(new AiRequestLog(userId, AiRequestLog.ASSISTANT_CHAT, promptHash, tokensUsed, latencyMs,
                errorCode));
    }
}
