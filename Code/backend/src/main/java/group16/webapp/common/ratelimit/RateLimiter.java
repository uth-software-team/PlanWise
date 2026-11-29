package group16.webapp.common.ratelimit;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * In-memory sliding-window limiter (SA-01, TV1 2026-11-30). One application instance only: counters live in this
 * JVM and reset on restart (no Redis in the MVP). Keys are built by the caller, e.g. {@code "login-ip:127.0.0.1"};
 * callers should hash personal data (emails) before using it in a key.
 */
@Component
public class RateLimiter {

    /** Above this many keys, old keys are swept so the map cannot grow without bound. */
    static final int SWEEP_THRESHOLD = 10_000;

    private final Map<String, Deque<Instant>> hits = new ConcurrentHashMap<>();
    private final Clock clock;

    @Autowired
    public RateLimiter() {
        this(Clock.systemUTC());
    }

    public RateLimiter(Clock clock) {
        this.clock = clock;
    }

    /**
     * Records one hit for {@code key} and returns true if at most {@code limit} hits (this one included) fall inside
     * the last {@code window}. A rejected hit is not recorded, so a client that waits gets through again.
     */
    public boolean tryAcquire(String key, int limit, Duration window) {
        if (limit <= 0) {
            return false;
        }
        Instant now = clock.instant();
        Instant cutoff = now.minus(window);
        if (hits.size() > SWEEP_THRESHOLD) {
            sweep(cutoff);
        }
        Deque<Instant> times = hits.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (times) {
            while (!times.isEmpty() && !times.peekFirst().isAfter(cutoff)) {
                times.pollFirst();
            }
            if (times.size() >= limit) {
                return false;
            }
            times.addLast(now);
            return true;
        }
    }

    /** Forgets all counters (tests). */
    public void reset() {
        hits.clear();
    }

    private void sweep(Instant cutoff) {
        hits.entrySet().removeIf(entry -> {
            Deque<Instant> times = entry.getValue();
            synchronized (times) {
                return times.isEmpty() || !times.peekLast().isAfter(cutoff);
            }
        });
    }
}
