package group16.webapp.modules.schedule.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.function.Supplier;

/**
 * Runs Generate and Confirm in a fresh transaction per attempt and restarts them (WP-3). A transaction that holds
 * locks cannot give them back, so it can never acquire an earlier-ranked lock it discovered late; it is rolled
 * back and the whole command runs again in a new transaction. Two causes restart a command, at most
 * {@value #MAX_ATTEMPTS} attempts in total, and nothing else is retried:
 * <ul>
 *   <li>{@link RestartRequired}: Confirm's reread under lock needs a group/assignment lock it does not hold;</li>
 *   <li>the named conflict on {@code uk_schedule_proposals_active_user}: two Generates for one owner with no draft
 *       to lock raced on the insert of the single active draft. The loser rolls back and, on the next attempt,
 *       finds the winner's draft and locks it. Since PR-T05 (F1) Generate takes the owner lock first, so this is
 *       only a fallback (no owner lock service wired).</li>
 * </ul>
 * After the last attempt the command fails with 409 {@code DATA_CONFLICT}. When the caller already runs inside a
 * transaction the body is run once in it: it cannot be restarted, so no restart is attempted.
 */
@Component
public class ScheduleRestartCoordinator {

    static final int MAX_ATTEMPTS = 3;
    static final String ACTIVE_DRAFT_CONSTRAINT = "uk_schedule_proposals_active_user";

    /** Thrown inside a command when its lock set must grow; the coordinator rolls back and restarts. */
    public static class RestartRequired extends RuntimeException {
        public RestartRequired() {
            super("Lock set changed; restart in a fresh transaction", null, false, false);
        }
    }

    private final TransactionTemplate template;

    public ScheduleRestartCoordinator(PlatformTransactionManager transactionManager) {
        this.template = new TransactionTemplate(transactionManager);
    }

    public <T> T execute(Supplier<T> command) {
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            return command.get();
        }
        for (int attempt = 1; ; attempt++) {
            try {
                return template.execute(status -> command.get());
            } catch (RestartRequired e) {
                if (attempt >= MAX_ATTEMPTS) {
                    throw new AppException(ErrorCode.DATA_CONFLICT);
                }
            } catch (DataIntegrityViolationException e) {
                if (!isActiveDraftConflict(e)) {
                    throw e;
                }
                if (attempt >= MAX_ATTEMPTS) {
                    throw new AppException(ErrorCode.DATA_CONFLICT);
                }
            }
        }
    }

    private static boolean isActiveDraftConflict(Throwable error) {
        for (Throwable t = error; t != null; t = t.getCause()) {
            String message = t.getMessage();
            if (message != null && message.contains(ACTIVE_DRAFT_CONSTRAINT)) {
                return true;
            }
            if (t.getCause() == t) {
                break;
            }
        }
        return false;
    }
}
