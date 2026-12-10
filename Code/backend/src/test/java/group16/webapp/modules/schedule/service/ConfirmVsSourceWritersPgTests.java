package group16.webapp.modules.schedule.service;

import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.auth.dto.ProfileUpdateRequest;
import group16.webapp.modules.auth.service.ProfileService;
import group16.webapp.modules.availability.api.RecurrenceType;
import group16.webapp.modules.availability.dto.AvailabilityRuleRequest;
import group16.webapp.modules.availability.dto.FixedEventRequest;
import group16.webapp.modules.availability.service.AvailabilityService;
import group16.webapp.modules.availability.service.FixedEventService;
import group16.webapp.modules.schedule.api.ScheduleApi;
import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.task.api.TaskCategory;
import group16.webapp.modules.task.api.TaskPriority;
import group16.webapp.modules.task.dto.TaskUpdateRequest;
import group16.webapp.modules.task.service.TaskService;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.time.Instant;
import java.util.List;

/**
 * WP-5 gate on PostgreSQL 16: Confirm against every writer of the owner's scheduling inputs in both commit orders
 * (Fixed Event, availability, timezone, deadline of a personal task), and the owner schedule lock itself: the case
 * without a draft when the writer starts, the first use of a missing lock row by two transactions, and a first use
 * inside a transaction that already holds other locks. The first operation keeps its transaction open until
 * {@code pg_stat_activity} shows the second one waiting on a lock.
 *
 * <ul>
 *   <li>Writer commits first: the waiting Confirm re-reads the new inputs and is rejected (409 CONSTRAINT_VIOLATION).</li>
 *   <li>Confirm commits first: the waiting writer then validates the CONFIRMED session and records the conflict.</li>
 * </ul>
 */
class ConfirmVsSourceWritersPgTests extends PostgresContainerTest {

    @Autowired private ScheduleService scheduleService;
    @Autowired private ScheduleApi scheduleApi;
    @Autowired private FixedEventService fixedEventService;
    @Autowired private AvailabilityService availabilityService;
    @Autowired private ProfileService profileService;
    @Autowired private TaskService taskService;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed();
        // Whole-day planning window: the timezone race uses a session at 01:00 local time (SCH-PW default 08-18).
        jdbc.update("UPDATE users SET planning_start = TIME '00:00', planning_end = TIME '23:59:59' WHERE id = ?",
                f.member);
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    // ------------------------------------------------------------------------------------------ helpers

    /** A PROPOSED batch with one session of the assignment tomorrow 10:00-11:00. Returns {proposal, session}. */
    private long[] draft() {
        long proposal = f.proposal(f.member, "PROPOSED");
        long session = f.session(proposal, f.taskId, f.member, f.assignmentId,
                Fixture.tomorrowAt(10), Fixture.tomorrowAt(11), "PROPOSED");
        return new long[] {proposal, session};
    }

    private Runnable confirm(long proposalId) {
        return () -> scheduleService.confirmProposal(f.member, proposalId, new ConfirmRequest(0));
    }

    private FixedEventRequest examOverTheSession() {
        return new FixedEventRequest("Exam", null, RecurrenceType.ONCE, null, null, null,
                Fixture.tomorrowAt(10), Fixture.tomorrowAt(11), null, null);
    }

    private List<String> activeConflicts() {
        return jdbc.queryForList("SELECT reason_code FROM schedule_conflicts WHERE owner_user_id = ? "
                + "AND status = 'ACTIVE' ORDER BY reason_code", String.class, f.member);
    }

    private int conflictNotifications() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM notifications WHERE user_id = ? "
                + "AND type = 'SCHEDULE_CONFLICT'", Integer.class, f.member);
    }

    private int confirmedSessionCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM schedule_sessions WHERE user_id = ? AND status = 'CONFIRMED'",
                Integer.class, f.member);
    }

    private int ownerLockRows() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM schedule_owner_locks WHERE user_id = ?", Integer.class,
                f.member);
    }

    // ------------------------------------------------------------------------------------------ Fixed Event

    @Test
    void fixedEventCommitsFirst_confirmIsRejected() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc,
                () -> fixedEventService.createFixedEvent(f.member, examOverTheSession()), confirm(d[0]));

        assertThat(results).containsExactly("OK", ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(confirmedSessionCount()).isZero();
        assertThat(f.sessionStatus(d[1])).isEqualTo("PROPOSED");
        assertThat(activeConflicts()).isEmpty();
    }

    @Test
    void confirmCommitsFirst_fixedEventRecordsTheConflictAndKeepsTheSession() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc, confirm(d[0]),
                () -> fixedEventService.createFixedEvent(f.member, examOverTheSession()));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CONFIRMED");
        assertThat(activeConflicts()).containsExactly("FIXED_EVENT_OVERLAP");
        assertThat(conflictNotifications()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE id = ?",
                java.sql.Timestamp.class, d[1]).toInstant()).as("sessions are never moved")
                .isEqualTo(Fixture.tomorrowAt(10));
    }

    // ------------------------------------------------------------------------------------------ availability

    private long tomorrowsRule() {
        int dayOfWeek = LocalDate.now(Fixture.ZONE).plusDays(1).getDayOfWeek().getValue();
        return jdbc.queryForObject("SELECT id FROM availability_rules WHERE user_id = ? AND day_of_week = ?",
                Long.class, f.member, dayOfWeek);
    }

    private Runnable deactivateTomorrowsRule() {
        long rule = tomorrowsRule();
        int dayOfWeek = LocalDate.now(Fixture.ZONE).plusDays(1).getDayOfWeek().getValue();
        return () -> availabilityService.updateRule(f.member, rule,
                new AvailabilityRuleRequest(dayOfWeek, LocalTime.of(0, 0), LocalTime.of(23, 59), false));
    }

    @Test
    void availabilityCommitsFirst_confirmIsRejected() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc, deactivateTomorrowsRule(), confirm(d[0]));

        assertThat(results).containsExactly("OK", ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(confirmedSessionCount()).isZero();
    }

    @Test
    void confirmCommitsFirst_availabilityRecordsTheConflict() throws Exception {
        long[] d = draft();

        List<String> results = race(transactionManager, jdbc, confirm(d[0]), deactivateTomorrowsRule());

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CONFIRMED");
        assertThat(activeConflicts()).containsExactly("OUTSIDE_AVAILABILITY");
    }

    // ------------------------------------------------------------------------------------------ timezone

    /** 18:00-19:00 UTC tomorrow: one day in Asia/Ho_Chi_Minh (01:00-02:00), but 23:45-00:45 in Asia/Kathmandu. */
    private long[] draftAcrossMidnightInKathmandu() {
        Instant start = LocalDate.now(ZoneOffset.UTC).plusDays(1).atTime(18, 0).toInstant(ZoneOffset.UTC);
        long proposal = f.proposal(f.member, "PROPOSED");
        long session = f.session(proposal, f.taskId, f.member, f.assignmentId, start,
                start.plusSeconds(3600), "PROPOSED");
        return new long[] {proposal, session};
    }

    private Runnable moveToKathmandu() {
        return () -> profileService.update(f.member, new ProfileUpdateRequest("Member", "Asia/Kathmandu", null, null));
    }

    @Test
    void timezoneCommitsFirst_confirmIsRejected() throws Exception {
        long[] d = draftAcrossMidnightInKathmandu();

        List<String> results = race(transactionManager, jdbc, moveToKathmandu(), confirm(d[0]));

        assertThat(results).containsExactly("OK", ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(confirmedSessionCount()).isZero();
    }

    @Test
    void confirmCommitsFirst_timezoneRecordsTheConflict() throws Exception {
        long[] d = draftAcrossMidnightInKathmandu();

        List<String> results = race(transactionManager, jdbc, confirm(d[0]), moveToKathmandu());

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CONFIRMED");
        assertThat(activeConflicts()).contains("INVALID_TIME_RANGE");
        assertThat(jdbc.queryForObject("SELECT timezone FROM users WHERE id = ?", String.class, f.member))
                .isEqualTo("Asia/Kathmandu");
    }

    // ------------------------------------------------------------------------------------------ personal task

    private long personalTask() {
        return jdbc.queryForObject("INSERT INTO tasks (owner_user_id, title, description, priority, category, "
                + "estimated_duration_minutes) VALUES (?, 'Essay', '', 'HIGH', 'STUDY', 60) RETURNING id",
                Long.class, f.member);
    }

    private long[] personalDraft(long task) {
        long proposal = f.proposal(f.member, "PROPOSED");
        long session = f.session(proposal, task, f.member, null, Fixture.tomorrowAt(10), Fixture.tomorrowAt(11),
                "PROPOSED");
        return new long[] {proposal, session};
    }

    private Runnable deadlineAtHalfPastTen(long task) {
        return () -> taskService.updateTask(f.member, task, new TaskUpdateRequest("Essay", "",
                Fixture.tomorrowAt(10).plusSeconds(1800), TaskPriority.HIGH, TaskCategory.STUDY, 60, null, 0));
    }

    @Test
    void personalDeadlineCommitsFirst_confirmIsRejected() throws Exception {
        long task = personalTask();
        long[] d = personalDraft(task);

        List<String> results = race(transactionManager, jdbc, deadlineAtHalfPastTen(task), confirm(d[0]));

        assertThat(results).containsExactly("OK", ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(confirmedSessionCount()).isZero();
    }

    @Test
    void confirmCommitsFirst_personalDeadlineRecordsTheConflict() throws Exception {
        long task = personalTask();
        long[] d = personalDraft(task);

        List<String> results = race(transactionManager, jdbc, confirm(d[0]), deadlineAtHalfPastTen(task));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(activeConflicts()).containsExactly("DEADLINE_EXCEEDED");
    }

    // ------------------------------------------------------------------------------------ the owner lock

    /**
     * The owner has no draft and no lock row when the writer starts. A draft is created and confirmed while the
     * writer still holds its transaction: Confirm must wait for the writer's owner lock (which also created the
     * row) and then see the new Fixed Event. Locking an existing draft row could not have closed this.
     */
    @Test
    void noDraftWhenTheWriterStarts_aConfirmThatStartsLaterStillWaitsAndSeesTheWrite() throws Exception {
        jdbc.update("DELETE FROM schedule_owner_locks WHERE user_id = ?", f.member);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_proposals WHERE user_id = ?", Integer.class,
                f.member)).isZero();

        List<String> results = race(transactionManager, jdbc,
                () -> fixedEventService.createFixedEvent(f.member, examOverTheSession()),
                () -> {
                    long[] d = draft();
                    confirm(d[0]).run();
                });

        assertThat(results).containsExactly("OK", ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(confirmedSessionCount()).isZero();
        assertThat(ownerLockRows()).isEqualTo(1);
    }

    /** No draft at all and the other order: Confirm of a pre-existing draft commits first, the writer waits. */
    @Test
    void firstUseOfAMissingLockRow_twoTransactionsCreateOneRowAndBothSucceed() throws Exception {
        jdbc.update("DELETE FROM schedule_owner_locks WHERE user_id = ?", f.member);

        List<String> results = race(transactionManager, jdbc,
                () -> scheduleApi.lockOwnersForSourceWrite(List.of(f.member)),
                () -> new TransactionTemplate(transactionManager).executeWithoutResult(
                        status -> scheduleApi.lockOwnersForSourceWrite(List.of(f.member))));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(ownerLockRows()).isEqualTo(1);
    }

    @Test
    void firstUseWhileTheFirstTransactionRollsBack_theSecondCreatesTheRow() throws Exception {
        jdbc.update("DELETE FROM schedule_owner_locks WHERE user_id = ?", f.member);
        TransactionTemplate tx = new TransactionTemplate(transactionManager);

        // The first transaction creates the row and rolls back; a later first use creates it again.
        tx.executeWithoutResult(status -> {
            scheduleApi.lockOwnersForSourceWrite(List.of(f.member));
            status.setRollbackOnly();
        });
        assertThat(ownerLockRows()).isZero();
        tx.executeWithoutResult(status -> scheduleApi.lockOwnersForSourceWrite(List.of(f.member)));
        assertThat(ownerLockRows()).isEqualTo(1);
    }

    /** The first use runs in the caller's transaction, so it never waits for locks the caller already holds. */
    @Test
    void firstUseInsideATransactionThatHoldsOtherLocksDoesNotWait() {
        jdbc.update("DELETE FROM schedule_owner_locks WHERE user_id = ?", f.member);

        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            jdbc.queryForList("SELECT id FROM task_assignments WHERE id = ? FOR UPDATE", f.assignmentId);
            jdbc.queryForList("SELECT id FROM team_groups WHERE id = ? FOR SHARE", f.groupId);
            jdbc.update("UPDATE users SET full_name = 'Locked' WHERE id = ?", f.member);
            scheduleApi.lockOwnersForSourceWrite(List.of(f.member));
        });

        assertThat(ownerLockRows()).isEqualTo(1);
    }
}
