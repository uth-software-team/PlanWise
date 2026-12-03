package group16.webapp.modules.schedule.service;

import static group16.webapp.support.PgLockCoordinator.outcome;
import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.availability.api.RecurrenceType;
import group16.webapp.modules.availability.dto.FixedEventRequest;
import group16.webapp.modules.availability.dto.RecurrenceRule;
import group16.webapp.modules.availability.service.FixedEventService;
import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.schedule.dto.ManualSessionRequest;
import group16.webapp.modules.schedule.dto.SessionMoveRequest;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.LocalDate;
import java.util.List;

/**
 * E1/E2 gate on PostgreSQL 16: Confirm against manual placement, move and personal-event writes in both commit orders,
 * stale versions, selected-subset atomicity and replacement targets. The first operation keeps its transaction open
 * until {@code pg_stat_activity} shows the second one waiting on a lock (see {@code PgLockCoordinator}).
 */
class ManualAndSelectedConfirmPgTests extends PostgresContainerTest {

    @Autowired private ScheduleService scheduleService;
    @Autowired private ManualScheduleService manualService;
    @Autowired private FixedEventService fixedEventService;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed();
        f.availableAllWeek(f.member);
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    // ------------------------------------------------------------------------------------------ helpers

    private long personalTask(String title, int minutes) {
        return jdbc.queryForObject("INSERT INTO tasks (owner_user_id, title, description, priority, category, "
                + "estimated_duration_minutes) VALUES (?, ?, '', 'HIGH', 'STUDY', ?) RETURNING id",
                Long.class, f.member, title, minutes);
    }

    /** A PROPOSED draft with one session of {@code task} from {@code startHour} to {@code endHour} tomorrow. */
    private long[] draft(long task, int startHour, int endHour) {
        long proposal = f.proposal(f.member, "PROPOSED");
        long session = f.session(proposal, task, f.member, null, Fixture.tomorrowAt(startHour),
                Fixture.tomorrowAt(endHour), "PROPOSED");
        return new long[] {proposal, session};
    }

    private long committedManual(long task, int startHour, int endHour) {
        return manualService.place(f.member, new ManualSessionRequest(task, Fixture.tomorrowAt(startHour),
                Fixture.tomorrowAt(endHour))).session().sessionId();
    }

    private Runnable confirm(long proposalId, ConfirmRequest request) {
        return () -> scheduleService.confirmProposal(f.member, proposalId, request);
    }

    private int confirmedCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM schedule_sessions WHERE user_id = ? AND status = 'CONFIRMED'",
                Integer.class, f.member);
    }

    private Runnable place(long task, int startHour, int endHour) {
        return () -> manualService.place(f.member, new ManualSessionRequest(task, Fixture.tomorrowAt(startHour),
                Fixture.tomorrowAt(endHour)));
    }

    private Runnable move(long session, int version, int startHour, int endHour) {
        return () -> manualService.move(f.member, session, new SessionMoveRequest(Fixture.tomorrowAt(startHour),
                Fixture.tomorrowAt(endHour), version));
    }

    // ------------------------------------------------------------------------------------------ manual place vs Confirm

    @Test
    void manualPlacementCommitsFirst_confirmIsRejectedForTheOverlap() throws Exception {
        long manualTask = personalTask("Manual", 60);
        long[] d = draft(personalTask("Draft", 60), 10, 11);

        List<String> results = race(transactionManager, jdbc, place(manualTask, 10, 11), confirm(d[0], new ConfirmRequest(0)));

        assertThat(results).containsExactly("OK", ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(f.sessionStatus(d[1])).isEqualTo("PROPOSED");
        assertThat(confirmedCount()).isEqualTo(1);
    }

    @Test
    void confirmCommitsFirst_manualPlacementIsSavedExactlyWithAnOverlapWarning() throws Exception {
        long manualTask = personalTask("Manual", 60);
        long[] d = draft(personalTask("Draft", 60), 10, 11);

        List<String> results = race(transactionManager, jdbc, confirm(d[0], new ConfirmRequest(0)), place(manualTask, 10, 11));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(confirmedCount()).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE task_id = ?",
                java.sql.Timestamp.class, manualTask).toInstant()).isEqualTo(Fixture.tomorrowAt(10));
    }

    // ------------------------------------------------------------------------------------------ move vs Confirm

    @Test
    void moveCommitsFirst_confirmIsRejected() throws Exception {
        long moved = committedManual(personalTask("Manual", 60), 13, 14);
        long[] d = draft(personalTask("Draft", 60), 10, 11);

        List<String> results = race(transactionManager, jdbc, move(moved, 0, 10, 11), confirm(d[0], new ConfirmRequest(0)));

        assertThat(results).containsExactly("OK", ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(f.sessionStatus(d[1])).isEqualTo("PROPOSED");
    }

    @Test
    void confirmCommitsFirst_moveIsSavedWithAnOverlapWarning() throws Exception {
        long moved = committedManual(personalTask("Manual", 60), 13, 14);
        long[] d = draft(personalTask("Draft", 60), 10, 11);

        List<String> results = race(transactionManager, jdbc, confirm(d[0], new ConfirmRequest(0)), move(moved, 0, 10, 11));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE id = ?", java.sql.Timestamp.class,
                moved).toInstant()).isEqualTo(Fixture.tomorrowAt(10));
    }

    @Test
    void twoMovesWithTheSameVersion_theSecondIsStale() throws Exception {
        long session = committedManual(personalTask("Manual", 120), 13, 14);

        List<String> results = race(transactionManager, jdbc, move(session, 0, 15, 16), move(session, 0, 11, 12));

        assertThat(results).containsExactly("OK", ErrorCode.STALE_VERSION.name());
        assertThat(jdbc.queryForObject("SELECT start_at FROM schedule_sessions WHERE id = ?", java.sql.Timestamp.class,
                session).toInstant()).isEqualTo(Fixture.tomorrowAt(15));
    }

    // ------------------------------------------------------------------------------------------ personal event series vs Confirm

    private FixedEventRequest dailySeriesOverTheDraft() {
        return new FixedEventRequest("Series", null, RecurrenceType.CUSTOM, null, null, null,
                Fixture.tomorrowAt(10), Fixture.tomorrowAt(11), null, null, "Asia/Ho_Chi_Minh", null, null,
                new RecurrenceRule(RecurrenceRule.Unit.DAY, 1, null, null, null, null, null,
                        RecurrenceRule.EndMode.COUNT, null, 3), null, null);
    }

    @Test
    void seriesCommitsFirst_confirmIsRejected() throws Exception {
        long[] d = draft(personalTask("Draft", 60), 10, 11);

        List<String> results = race(transactionManager, jdbc,
                () -> fixedEventService.createFixedEvent(f.member, dailySeriesOverTheDraft()),
                confirm(d[0], new ConfirmRequest(0)));

        assertThat(results).containsExactly("OK", ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(confirmedCount()).isZero();
    }

    @Test
    void confirmCommitsFirst_seriesIsSavedAndTheSessionIsKept() throws Exception {
        long[] d = draft(personalTask("Draft", 60), 10, 11);

        List<String> results = race(transactionManager, jdbc, confirm(d[0], new ConfirmRequest(0)),
                () -> fixedEventService.createFixedEvent(f.member, dailySeriesOverTheDraft()));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_conflicts WHERE owner_user_id = ? "
                + "AND status = 'ACTIVE'", Integer.class, f.member)).isEqualTo(1);
    }

    // ------------------------------------------------------------------------------------------ selected subset

    @Test
    void aSelectedConfirmThatFailsOnOneSessionCommitsNothing() throws Exception {
        long taskA = personalTask("A", 60);
        long taskB = personalTask("B", 60);
        long proposal = f.proposal(f.member, "PROPOSED");
        long a = f.session(proposal, taskA, f.member, null, Fixture.tomorrowAt(9), Fixture.tomorrowAt(10), "PROPOSED");
        long b = f.session(proposal, taskB, f.member, null, Fixture.tomorrowAt(10), Fixture.tomorrowAt(11), "PROPOSED");
        committedManual(personalTask("Blocker", 60), 10, 11);

        String result = outcome(confirm(proposal, new ConfirmRequest(0, List.of(a, b), null)));

        assertThat(result).isEqualTo(ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(f.sessionStatus(a)).isEqualTo("PROPOSED");
        assertThat(f.sessionStatus(b)).isEqualTo("PROPOSED");
        assertThat(f.proposalStatus(proposal)).isEqualTo("PROPOSED");
    }

    @Test
    void aSelectedSubsetConfirmsOnlyThoseSessionsAndCancelsTheRest() throws Exception {
        long proposal = f.proposal(f.member, "PROPOSED");
        long a = f.session(proposal, personalTask("A", 60), f.member, null, Fixture.tomorrowAt(9), Fixture.tomorrowAt(10), "PROPOSED");
        long b = f.session(proposal, personalTask("B", 60), f.member, null, Fixture.tomorrowAt(11), Fixture.tomorrowAt(12), "PROPOSED");

        assertThat(outcome(confirm(proposal, new ConfirmRequest(0, List.of(b), null)))).isEqualTo("OK");

        assertThat(f.sessionStatus(a)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(a)).isEqualTo("NOT_SELECTED");
        assertThat(f.sessionStatus(b)).isEqualTo("CONFIRMED");
        assertThat(f.proposalStatus(proposal)).isEqualTo("CONFIRMED");
        assertThat(outcome(confirm(proposal, new ConfirmRequest(1, List.of(), null)))).isEqualTo(ErrorCode.DATA_CONFLICT.name());
    }

    // ------------------------------------------------------------------------------------------ replacement

    private ConfirmRequest replace(long draftSession, long target, int targetVersion) {
        return new ConfirmRequest(0, List.of(draftSession),
                List.of(new ConfirmRequest.Replacement(draftSession, target, targetVersion)));
    }

    @Test
    void moveCommitsFirst_confirmWithTheOldTargetVersionIsStale() throws Exception {
        long task = personalTask("Task", 120);
        long target = committedManual(task, 13, 14);
        long[] d = draft(task, 9, 10);

        List<String> results = race(transactionManager, jdbc, move(target, 0, 15, 16),
                confirm(d[0], replace(d[1], target, 0)));

        assertThat(results).containsExactly("OK", ErrorCode.STALE_VERSION.name());
        assertThat(f.sessionStatus(target)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("PROPOSED");
    }

    @Test
    void confirmCommitsFirst_movingTheReplacedSessionIsRefused() throws Exception {
        long task = personalTask("Task", 120);
        long target = committedManual(task, 13, 14);
        long[] d = draft(task, 9, 10);

        List<String> results = race(transactionManager, jdbc, confirm(d[0], replace(d[1], target, 0)),
                move(target, 0, 15, 16));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(f.sessionStatus(target)).isEqualTo("CANCELLED");
        assertThat(f.sessionCancelReason(target)).isEqualTo("REPLACED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("CONFIRMED");
    }

    @Test
    void aSessionOfAnotherUserCannotBeReplaced() throws Exception {
        long task = personalTask("Task", 120);
        long[] d = draft(task, 9, 10);
        long stranger = f.insertUser("Stranger");
        long strangerTask = jdbc.queryForObject("INSERT INTO tasks (owner_user_id, title, description, priority, "
                + "category, estimated_duration_minutes) VALUES (?, 'Theirs', '', 'HIGH', 'STUDY', 60) RETURNING id",
                Long.class, stranger);
        long strangerProposal = f.proposal(stranger, "CONFIRMED");
        long foreign = f.session(strangerProposal, strangerTask, stranger, null, Fixture.tomorrowAt(14),
                Fixture.tomorrowAt(15), "CONFIRMED");

        assertThat(outcome(confirm(d[0], replace(d[1], foreign, 0)))).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND.name());
        assertThat(f.sessionStatus(foreign)).isEqualTo("CONFIRMED");
        assertThat(f.sessionStatus(d[1])).isEqualTo("PROPOSED");
        assertThat(LocalDate.now()).isNotNull();
    }
}
