package group16.webapp.common.mail;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Sends emails off the request thread, after the surrounding transaction commits (or right away when there is
 * none). The caller never waits for SMTP, so a slow or failing mail server cannot block a request, and response
 * time does not show whether an email was sent (account enumeration). A rolled-back transaction sends nothing.
 * Failures are logged with kind and user id only, never the address or the body.
 * Uses its own small bounded pool instead of a Spring {@code Executor} bean, so Boot's default task executor is
 * left as it is.
 */
@Component
public class MailDispatcher {

    private static final Logger log = LoggerFactory.getLogger(MailDispatcher.class);

    private final EmailSender sender;
    private final Executor executor;
    private final ExecutorService ownedPool;

    @Autowired
    public MailDispatcher(EmailSender sender) {
        this(sender, newPool());
    }

    private MailDispatcher(EmailSender sender, ExecutorService pool) {
        this.sender = sender;
        this.executor = pool;
        this.ownedPool = pool;
    }

    /** For unit tests: e.g. {@code Runnable::run} to send on the calling thread. */
    public MailDispatcher(EmailSender sender, Executor executor) {
        this.sender = sender;
        this.executor = executor;
        this.ownedPool = null;
    }

    public void sendAfterCommit(EmailMessage message) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    submit(message);
                }
            });
        } else {
            submit(message);
        }
    }

    private void submit(EmailMessage message) {
        try {
            executor.execute(() -> deliver(message));
        } catch (RuntimeException e) {
            log.warn("Email {} for user id {} dropped: mail queue is full", message.kind(), message.userId());
        }
    }

    private void deliver(EmailMessage message) {
        try {
            sender.send(message);
            log.info("Email {} sent for user id {}", message.kind(), message.userId());
        } catch (Exception e) {
            // Exception messages from SMTP may echo the recipient, so only the type is logged.
            log.warn("Email {} for user id {} failed: {}", message.kind(), message.userId(), e.getClass().getName());
        }
    }

    @PreDestroy
    void shutdown() throws InterruptedException {
        if (ownedPool != null) {
            ownedPool.shutdown();
            ownedPool.awaitTermination(5, TimeUnit.SECONDS);
        }
    }

    private static ExecutorService newPool() {
        AtomicInteger counter = new AtomicInteger();
        return new ThreadPoolExecutor(1, 2, 60, TimeUnit.SECONDS, new ArrayBlockingQueue<>(200), runnable -> {
            Thread thread = new Thread(runnable, "mail-" + counter.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        }, new ThreadPoolExecutor.AbortPolicy());
    }
}
