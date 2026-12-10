package group16.webapp.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.fail;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Deterministic coordination of two commit orders on PostgreSQL (WP-3 gate), plus a committed-rows fixture for the
 * assignment lifecycle tests. {@link #race} runs the first operation in a transaction that stays open after the
 * operation returned (its locks are kept), waits until a backend of the test database really waits on a lock held
 * by it (polling {@code pg_stat_activity}, no sleeps tuned to timing), and only then commits the first
 * transaction. Both outcomes are returned in that order.
 */
public final class PgLockCoordinator {

    public static final long TIMEOUT_SECONDS = 20;

    private PgLockCoordinator() {
    }

    /** "OK", the error code name, or the details of anything unexpected (shown in the assertion message). */
    public static String outcome(Runnable action) {
        try {
            action.run();
            return "OK";
        } catch (AppException e) {
            return e.getErrorCode().name();
        } catch (OptimisticLockingFailureException e) {
            // Mapped to 409 STALE_VERSION by GlobalExceptionHandler.
            return ErrorCode.STALE_VERSION.name();
        } catch (RuntimeException e) {
            return "UNEXPECTED " + e.getClass().getName() + ": " + e.getMessage();
        }
    }

    /**
     * {@code first} runs in an outer transaction that is held open; {@code second} runs in its own thread and
     * transaction and must block on a lock held by {@code first}; then {@code first} commits.
     */
    public static List<String> race(PlatformTransactionManager transactionManager, JdbcTemplate jdbc,
                                    Runnable first, Runnable second) throws Exception {
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        CountDownLatch firstDone = new CountDownLatch(1);
        CountDownLatch releaseFirst = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<String> firstResult = executor.submit(() -> tx.execute(status -> {
                String result = outcome(first);
                firstDone.countDown();
                await(releaseFirst);
                return result;
            }));
            if (!firstDone.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                fail("the first operation did not finish");
            }
            Future<String> secondResult = executor.submit(() -> outcome(second));
            awaitLockWaiter(jdbc);
            releaseFirst.countDown();
            return List.of(firstResult.get(TIMEOUT_SECONDS, TimeUnit.SECONDS),
                    secondResult.get(TIMEOUT_SECONDS, TimeUnit.SECONDS));
        } finally {
            releaseFirst.countDown();
            executor.shutdownNow();
        }
    }

    /** Polls until a backend of this database waits on a lock (pg test classes run one at a time). */
    public static void awaitLockWaiter(JdbcTemplate jdbc) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(TIMEOUT_SECONDS);
        while (System.nanoTime() < deadline) {
            Integer waiting = jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity"
                    + " WHERE datname = current_database() AND wait_event_type = 'Lock'", Integer.class);
            if (waiting != null && waiting > 0) {
                return;
            }
            Thread.sleep(20);
        }
        fail("the second operation never waited on a lock held by the first one");
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                throw new IllegalStateException("release signal not received");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    /**
     * Committed fixture of one group with a LEADER, an assignee ({@code member}) and a bystander, one group task and
     * one ACCEPTED assignment with a scheduling budget, plus helpers for proposals, sessions and availability.
     * Memberships start an hour in the past, so every assignment created later is in the current admission.
     */
    public static final class Fixture {

        public static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

        public final JdbcTemplate jdbc;
        private final List<Long> userIds = new ArrayList<>();
        public long leader;
        public long member;
        public long other;
        public long groupId;
        public long taskId;
        public long assignmentId;

        public Fixture(JdbcTemplate jdbc) {
            this.jdbc = jdbc;
        }

        /** Group, three members, a 120-minute group task and its ACCEPTED assignment (budget 120). */
        public Fixture seed() {
            leader = insertUser("leader");
            member = insertUser("member");
            other = insertUser("other");
            groupId = jdbc.queryForObject("INSERT INTO team_groups (created_by_user_id, group_name, description) "
                    + "VALUES (?, 'Lifecycle', '') RETURNING id", Long.class, leader);
            addMember(leader, "LEADER");
            addMember(member, "MEMBER");
            addMember(other, "MEMBER");
            taskId = groupTask("Report", 120);
            assignmentId = assignment(taskId, member, "ACCEPTED", 120);
            availableAllWeek(member);
            return this;
        }

        public long insertUser(String name) {
            Long id = jdbc.queryForObject(
                    "INSERT INTO users (email, password_hash, full_name) VALUES (?, 'x', 'Lifecycle') RETURNING id",
                    Long.class, "lc-" + name + "-" + UUID.randomUUID() + "@example.com");
            assertThat(id).isNotNull();
            userIds.add(id);
            return id;
        }

        public void addMember(long userId, String role) {
            jdbc.update("INSERT INTO group_members (group_id, user_id, role, joined_at) "
                    + "VALUES (?, ?, ?, CURRENT_TIMESTAMP - INTERVAL '1 hour')", groupId, userId, role);
        }

        public long groupTask(String title, int estimate) {
            return jdbc.queryForObject("INSERT INTO tasks (owner_user_id, group_id, title, description, priority, "
                    + "category, estimated_duration_minutes) VALUES (?, ?, ?, '', 'HIGH', 'PROJECT', ?) "
                    + "RETURNING id", Long.class, leader, groupId, title, estimate);
        }

        public long assignment(long task, long assignee, String status, Integer budget) {
            String responded = status.equals("PENDING") ? "NULL" : "CURRENT_TIMESTAMP";
            return jdbc.queryForObject("INSERT INTO task_assignments (task_id, assignee_user_id, assigned_by_user_id, "
                    + "status, responded_at, budget_minutes) VALUES (?, ?, ?, ?, " + responded + ", ?) RETURNING id",
                    Long.class, task, assignee, leader, status, budget);
        }

        /**
         * 00:00-23:59 on all seven days in the default timezone, with a whole-day planning window (SCH-PW cuts
         * availability to the window; the 08:00-18:00 default would make tests depend on the time of day).
         */
        public void availableAllWeek(long userId) {
            for (int day = 1; day <= 7; day++) {
                jdbc.update("INSERT INTO availability_rules (user_id, day_of_week, start_time, end_time) "
                        + "VALUES (?, ?, TIME '00:00', TIME '23:59')", userId, day);
            }
            jdbc.update("UPDATE users SET planning_start = TIME '00:00', planning_end = TIME '23:59:59' WHERE id = ?",
                    userId);
        }

        /** Tomorrow {@code hour}:00 in the default timezone, so a session of up to a few hours stays in one day. */
        public static Instant tomorrowAt(int hour) {
            return LocalDate.now(ZONE).plusDays(1).atTime(hour, 0).atZone(ZONE).toInstant();
        }

        public long proposal(long userId, String status) {
            String confirmed = status.equals("CONFIRMED") ? "CURRENT_TIMESTAMP" : "NULL";
            return jdbc.queryForObject("INSERT INTO schedule_proposals (user_id, week_start, horizon_start, "
                    + "horizon_end, source, status, confirmed_at) VALUES (?, CURRENT_DATE, "
                    + "CURRENT_TIMESTAMP - INTERVAL '10 days', CURRENT_TIMESTAMP + INTERVAL '10 days', 'ENGINE', ?, "
                    + confirmed + ") RETURNING id", Long.class, userId, status);
        }

        public long session(long proposalId, long task, long userId, Long assignment, Instant start, Instant end,
                            String status) {
            return jdbc.queryForObject("INSERT INTO schedule_sessions (proposal_id, task_id, user_id, assignment_id, "
                    + "start_at, end_at, status) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id", Long.class,
                    proposalId, task, userId, assignment, java.sql.Timestamp.from(start),
                    java.sql.Timestamp.from(end), status);
        }

        public String sessionStatus(long sessionId) {
            return jdbc.queryForObject("SELECT status FROM schedule_sessions WHERE id = ?", String.class, sessionId);
        }

        public String sessionCancelReason(long sessionId) {
            return jdbc.queryForObject("SELECT cancel_reason FROM schedule_sessions WHERE id = ?", String.class,
                    sessionId);
        }

        public String proposalStatus(long proposalId) {
            return jdbc.queryForObject("SELECT status FROM schedule_proposals WHERE id = ?", String.class,
                    proposalId);
        }

        public String assignmentStatus(long id) {
            return jdbc.queryForObject("SELECT status FROM task_assignments WHERE id = ?", String.class, id);
        }

        public int historyCount(long assignmentId, String eventType) {
            return jdbc.queryForObject("SELECT COUNT(*) FROM assignment_history WHERE assignment_id = ? "
                    + "AND event_type = ?", Integer.class, assignmentId, eventType);
        }

        /** Removes this fixture's rows, children first (foreign keys). */
        public void cleanUp() {
            if (userIds.isEmpty()) {
                return;
            }
            String users = userIds.toString().replace('[', '(').replace(']', ')');
            // Shared group events (V21): requests, invitees and events of the fixture's groups, children first.
            String groups = "(SELECT id FROM team_groups WHERE created_by_user_id IN " + users + ")";
            jdbc.update("DELETE FROM group_event_requests WHERE group_id IN " + groups);
            jdbc.update("DELETE FROM group_event_invitees WHERE event_id IN "
                    + "(SELECT id FROM group_events WHERE group_id IN " + groups + ")");
            jdbc.update("DELETE FROM group_events WHERE group_id IN " + groups);
            jdbc.update("DELETE FROM assignment_history WHERE assignee_user_id IN " + users);
            jdbc.update("DELETE FROM schedule_sessions WHERE user_id IN " + users);
            jdbc.update("DELETE FROM schedule_proposals WHERE user_id IN " + users);
            jdbc.update("DELETE FROM availability_rules WHERE user_id IN " + users);
            jdbc.update("DELETE FROM fixed_events WHERE user_id IN " + users);
            jdbc.update("DELETE FROM notifications WHERE user_id IN " + users);
            jdbc.update("DELETE FROM task_assignments WHERE assignee_user_id IN " + users);
            jdbc.update("DELETE FROM tasks WHERE owner_user_id IN " + users);
            jdbc.update("DELETE FROM group_invitations WHERE inviter_user_id IN " + users);
            jdbc.update("DELETE FROM group_members WHERE user_id IN " + users);
            jdbc.update("DELETE FROM team_groups WHERE created_by_user_id IN " + users);
            jdbc.update("DELETE FROM users WHERE id IN " + users);
            userIds.clear();
        }
    }
}
