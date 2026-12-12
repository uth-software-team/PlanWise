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
 *
 * <p>Each key keeps the window of its latest call, and the sweep drops a key only when its last hit is older than
 * that key's own window (AN-01, TV1 2026-12-11): a call with a short window never erases a counter of a longer
 * window (e.g. the 60 s email cooldown must not reset the 15 min per-email login limit).
 */
@Component
public class RateLimiter {

    /** Above this many keys, old keys are swept so the map cannot grow without bound. */
    static final int SWEEP_THRESHOLD = 10_000;

    /** Hits of one key and the window of its latest call; guarded by its own monitor. */
    private static final class Bucket {
        private final Deque<Instant> times = new ArrayDeque<>();
        private Duration window = Duration.ZERO;
    }

    private final Map<String, Bucket> hits = new ConcurrentHashMap<>();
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
            sweep(now);
        }
        Bucket bucket = hits.computeIfAbsent(key, k -> new Bucket());
        synchronized (bucket) {
            bucket.window = window;
            Deque<Instant> times = bucket.times;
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

    /** Drops every key whose hits have all left that key's own window. */
    private void sweep(Instant now) {
        hits.entrySet().removeIf(entry -> {
            Bucket bucket = entry.getValue();
            synchronized (bucket) {
                return bucket.times.isEmpty() || !bucket.times.peekLast().isAfter(now.minus(bucket.window));
            }
        });
    }
}
