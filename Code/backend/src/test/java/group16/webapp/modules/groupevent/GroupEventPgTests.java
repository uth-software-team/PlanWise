package group16.webapp.modules.groupevent;

import static group16.webapp.support.PgLockCoordinator.outcome;
import static group16.webapp.support.PgLockCoordinator.race;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.group.dto.CommonTimesResponse.Status;
import group16.webapp.modules.group.service.GroupService;
import group16.webapp.modules.groupevent.api.GroupEventApi;
import group16.webapp.modules.groupevent.dto.GroupEventCreateRequest;
import group16.webapp.modules.groupevent.dto.GroupEventCreateRequest.ExpectedParticipant;
import group16.webapp.modules.groupevent.dto.GroupEventRespondRequest.Decision;
import group16.webapp.modules.groupevent.service.GroupEventService;
import group16.webapp.modules.groupevent.service.GroupEventService.CreateResult;
import group16.webapp.modules.schedule.dto.ConfirmRequest;
import group16.webapp.modules.schedule.service.ScheduleService;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Shared group events on PostgreSQL 16: concurrent identical creates, key reuse, rollback, and every event command
 * against Confirm and against a membership removal in both commit orders (deterministic through
 * {@code PgLockCoordinator.race}: the second operation must really wait on a lock held by the first).
 */
class GroupEventPgTests extends PostgresContainerTest {

    @Autowired private GroupEventService events;
    @Autowired private GroupEventApi eventApi;
    @Autowired private ScheduleService scheduleService;
    @Autowired private GroupService groupService;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;
    private Instant start;
    private Instant end;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed();
        f.availableAllWeek(f.other);
        start = Fixture.tomorrowAt(10);
        end = Fixture.tomorrowAt(11);
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    // ------------------------------------------------------------------------------------------ create

    @Test
    void concurrentIdenticalCreatesCreateExactlyOneEvent() throws Exception {
        GroupEventCreateRequest request = request("Planning", "key-" + UUID.randomUUID(), start, end);
        int threads = 8;
        ExecutorService executor = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<Object>> futures = new ArrayList<>();
        for (int i = 0; i < threads; i++) {
            futures.add(executor.submit(() -> {
                ready.countDown();
                go.await();
                try {
                    return events.create(f.leader, f.groupId, request);
                } catch (RuntimeException e) {
                    return e;
                }
            }));
        }
        ready.await();
        go.countDown();
        List<Object> results = new ArrayList<>();
        for (Future<Object> future : futures) {
            results.add(future.get(60, TimeUnit.SECONDS));
        }
        executor.shutdownNow();

        assertThat(results).allSatisfy(r -> assertThat(r).isInstanceOf(CreateResult.class));
        List<CreateResult> created = results.stream().map(r -> (CreateResult) r).toList();
        assertThat(created.stream().filter(CreateResult::created)).hasSize(1);
        assertThat(created.stream().map(r -> r.event().id()).distinct()).hasSize(1);
        assertThat(count("SELECT COUNT(*) FROM group_events WHERE group_id = ?", f.groupId)).isEqualTo(1);
        assertThat(count("SELECT COUNT(*) FROM group_event_requests WHERE group_id = ? AND event_id IS NOT NULL",
                f.groupId)).isEqualTo(1);
        assertThat(count("SELECT COUNT(*) FROM group_event_invitees")).isEqualTo(2);
        assertThat(count("SELECT COUNT(*) FROM notifications WHERE type = 'GROUP_EVENT_INVITED' AND user_id = ?",
                f.member)).isEqualTo(1);
    }

    @Test
    void concurrentCreatesWithTheSameKeyButDifferentRequestsAllowOnlyOne() throws Exception {
        String key = "key-" + UUID.randomUUID();
        GroupEventCreateRequest first = request("Planning", key, start, end);
        GroupEventCreateRequest second = request("Retro", key, start, end);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch go = new CountDownLatch(1);
        Callable<String> a = () -> {
            go.await();
            return outcome(() -> events.create(f.leader, f.groupId, first));
        };
        Callable<String> b = () -> {
            go.await();
            return outcome(() -> events.create(f.leader, f.groupId, second));
        };
        Future<String> fa = executor.submit(a);
        Future<String> fb = executor.submit(b);
        go.countDown();
        List<String> results = List.of(fa.get(60, TimeUnit.SECONDS), fb.get(60, TimeUnit.SECONDS));
        executor.shutdownNow();

        assertThat(results).containsExactlyInAnyOrder("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(count("SELECT COUNT(*) FROM group_events WHERE group_id = ?", f.groupId)).isEqualTo(1);
        assertThat(count("SELECT COUNT(*) FROM group_event_requests WHERE group_id = ?", f.groupId)).isEqualTo(1);
    }

    @Test
    void aRejectedCreateRollsBackTheKeyAndTheCorrectedRequestWithTheSameKeyIsCreated() {
        String key = "key-" + UUID.randomUUID();
        GroupEventCreateRequest stale = new GroupEventCreateRequest("Planning", null, null, start, end,
                List.of(f.member, f.other), key,
                List.of(new ExpectedParticipant(f.member, Status.UNCONFIRMED),
                        new ExpectedParticipant(f.other, Status.AVAILABLE)), true);

        assertThat(outcome(() -> events.create(f.leader, f.groupId, stale))).isEqualTo("DATA_CONFLICT");
        assertThat(count("SELECT COUNT(*) FROM group_event_requests WHERE group_id = ?", f.groupId)).isZero();
        assertThat(count("SELECT COUNT(*) FROM group_events WHERE group_id = ?", f.groupId)).isZero();
        assertThat(count("SELECT COUNT(*) FROM notifications WHERE type = 'GROUP_EVENT_INVITED'")).isZero();

        assertThat(events.create(f.leader, f.groupId, request("Planning", key, start, end)).created()).isTrue();
    }

    @Test
    void aFailureAfterTheKeyWasReservedLeavesNoRowBehind() {
        GroupEventCreateRequest pastEvent = request("Planning", "key-" + UUID.randomUUID(),
                Instant.now().minusSeconds(7200), Instant.now().minusSeconds(3600));

        assertThat(outcome(() -> events.create(f.leader, f.groupId, pastEvent)))
                .isEqualTo(ErrorCode.INVALID_TIME_RANGE.name());

        assertThat(count("SELECT COUNT(*) FROM group_event_requests WHERE group_id = ?", f.groupId)).isZero();
        assertThat(count("SELECT COUNT(*) FROM group_events WHERE group_id = ?", f.groupId)).isZero();
    }

    // ------------------------------------------------------------------------------------------ against Confirm

    @Test
    void acceptCommitsFirst_confirmIsRejectedAndTheSessionStaysProposed() throws Exception {
        long eventId = createEvent();
        long[] draft = draft();

        List<String> results = race(transactionManager, jdbc,
                () -> events.respond(f.member, eventId, Decision.ACCEPT), confirm(draft[0]));

        assertThat(results).containsExactly("OK", ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(f.sessionStatus(draft[1])).isEqualTo("PROPOSED");
        assertThat(invitation(eventId, f.member)).isEqualTo("ACCEPTED");
    }

    @Test
    void confirmCommitsFirst_acceptIsRejectedAndTheInvitationStaysPending() throws Exception {
        long eventId = createEvent();
        long[] draft = draft();

        List<String> results = race(transactionManager, jdbc, confirm(draft[0]),
                () -> events.respond(f.member, eventId, Decision.ACCEPT));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(f.sessionStatus(draft[1])).isEqualTo("CONFIRMED");
        assertThat(invitation(eventId, f.member)).isEqualTo("PENDING");
        assertThat(eventApi.reservedIntervals(f.member, start.minusSeconds(60), end.plusSeconds(60)))
                .as("only the confirmed session blocks, no event reservation").isEmpty();
    }

    @Test
    void cancelCommitsFirst_theWaitingConfirmThenSucceeds() throws Exception {
        long eventId = createEvent();
        accept(eventId, f.member);
        long[] draft = draft();

        List<String> results = race(transactionManager, jdbc,
                () -> events.cancel(f.leader, eventId), confirm(draft[0]));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(f.sessionStatus(draft[1])).isEqualTo("CONFIRMED");
        assertThat(eventStatus(eventId)).isEqualTo("CANCELLED");
        assertThat(eventApi.reservedIntervals(f.member, start.minusSeconds(60), end.plusSeconds(60))).isEmpty();
    }

    @Test
    void confirmFirstIsRejectedWhileTheAcceptedEventIsActiveAndSucceedsAfterTheCancel() {
        long eventId = createEvent();
        accept(eventId, f.member);
        long[] draft = draft();

        assertThat(outcome(confirm(draft[0]))).isEqualTo(ErrorCode.CONSTRAINT_VIOLATION.name());
        assertThat(f.sessionStatus(draft[1])).isEqualTo("PROPOSED");

        events.cancel(f.leader, eventId);
        assertThat(outcome(confirm(draft[0]))).isEqualTo("OK");
        assertThat(f.sessionStatus(draft[1])).isEqualTo("CONFIRMED");
    }

    // ------------------------------------------------------------------------------------------ accept vs cancel

    @Test
    void acceptCommitsFirst_theWaitingCancelReleasesTheReservation() throws Exception {
        long eventId = createEvent();

        List<String> results = race(transactionManager, jdbc,
                () -> events.respond(f.member, eventId, Decision.ACCEPT), () -> events.cancel(f.leader, eventId));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(eventStatus(eventId)).isEqualTo("CANCELLED");
        assertThat(eventApi.reservedIntervals(f.member, start.minusSeconds(60), end.plusSeconds(60))).isEmpty();
    }

    @Test
    void cancelCommitsFirst_theWaitingAcceptSeesTheCancelledEvent() throws Exception {
        long eventId = createEvent();

        List<String> results = race(transactionManager, jdbc,
                () -> events.cancel(f.leader, eventId), () -> events.respond(f.member, eventId, Decision.ACCEPT));

        assertThat(results).containsExactly("OK", ErrorCode.DATA_CONFLICT.name());
        assertThat(invitation(eventId, f.member)).isEqualTo("PENDING");
    }

    @Test
    void concurrentCancelsAndResponsesOfTwoEventsNeverDeadlockAndEndConsistent() throws Exception {
        long first = createEvent();
        long second = events.create(f.leader, f.groupId, request("Second", "key-" + UUID.randomUUID(),
                Fixture.tomorrowAt(14), Fixture.tomorrowAt(15))).event().id();
        accept(first, f.member);
        accept(second, f.other);
        accept(first, f.other);

        ExecutorService executor = Executors.newFixedThreadPool(6);
        CountDownLatch go = new CountDownLatch(1);
        List<Callable<String>> tasks = List.of(
                () -> run(go, () -> events.cancel(f.leader, first)),
                () -> run(go, () -> events.cancel(f.leader, second)),
                () -> run(go, () -> events.respond(f.member, first, Decision.DECLINE)),
                () -> run(go, () -> events.respond(f.other, second, Decision.DECLINE)),
                () -> run(go, () -> events.respond(f.member, second, Decision.ACCEPT)),
                () -> run(go, () -> events.respond(f.other, first, Decision.ACCEPT)));
        List<Future<String>> futures = tasks.stream().map(executor::submit).toList();
        go.countDown();
        List<String> results = new ArrayList<>();
        for (Future<String> future : futures) {
            results.add(future.get(60, TimeUnit.SECONDS));
        }
        executor.shutdownNow();

        assertThat(results).allSatisfy(r -> assertThat(r).isIn("OK", ErrorCode.DATA_CONFLICT.name()));
        assertThat(eventStatus(first)).isEqualTo("CANCELLED");
        assertThat(eventStatus(second)).isEqualTo("CANCELLED");
        assertThat(eventApi.reservedIntervals(f.member, start.minusSeconds(60), Fixture.tomorrowAt(16))).isEmpty();
        assertThat(eventApi.reservedIntervals(f.other, start.minusSeconds(60), Fixture.tomorrowAt(16))).isEmpty();
    }

    // ------------------------------------------------------------------------------------------ membership removal

    @Test
    void removalCommitsFirst_theWaitingAcceptIsForbidden() throws Exception {
        long eventId = createEvent();

        List<String> results = race(transactionManager, jdbc,
                () -> groupService.removeMember(f.leader, f.groupId, f.member, null),
                () -> events.respond(f.member, eventId, Decision.ACCEPT));

        assertThat(results).containsExactly("OK", ErrorCode.FORBIDDEN.name());
        assertThat(invitation(eventId, f.member)).isEqualTo("WITHDRAWN");
        assertThat(eventApi.reservedIntervals(f.member, start.minusSeconds(60), end.plusSeconds(60))).isEmpty();
    }

    @Test
    void acceptCommitsFirst_theWaitingRemovalWithdrawsTheAcceptedInvitation() throws Exception {
        long eventId = createEvent();

        List<String> results = race(transactionManager, jdbc,
                () -> events.respond(f.member, eventId, Decision.ACCEPT),
                () -> groupService.removeMember(f.leader, f.groupId, f.member, null));

        assertThat(results).containsExactly("OK", "OK");
        assertThat(invitation(eventId, f.member)).isEqualTo("WITHDRAWN");
        assertThat(invitation(eventId, f.other)).isEqualTo("PENDING");
        assertThat(eventApi.reservedIntervals(f.member, start.minusSeconds(60), end.plusSeconds(60))).isEmpty();
    }

    // ------------------------------------------------------------------------------------------ helpers

    private GroupEventCreateRequest request(String title, String key, Instant from, Instant to) {
        return new GroupEventCreateRequest(title, null, null, from, to, List.of(f.member, f.other), key,
                List.of(new ExpectedParticipant(f.member, Status.AVAILABLE),
                        new ExpectedParticipant(f.other, Status.AVAILABLE)), false);
    }

    private long createEvent() {
        return events.create(f.leader, f.groupId, request("Planning", "key-" + UUID.randomUUID(), start, end))
                .event().id();
    }

    private void accept(long eventId, long userId) {
        events.respond(userId, eventId, Decision.ACCEPT);
    }

    /** A PROPOSED batch with one session of the member's assignment over the event slot. Returns {proposal, session}. */
    private long[] draft() {
        long proposal = f.proposal(f.member, "PROPOSED");
        long session = f.session(proposal, f.taskId, f.member, f.assignmentId, start, end, "PROPOSED");
        return new long[] {proposal, session};
    }

    private Runnable confirm(long proposalId) {
        return () -> scheduleService.confirmProposal(f.member, proposalId, new ConfirmRequest(0));
    }

    private static String run(CountDownLatch go, Runnable action) throws InterruptedException {
        go.await();
        return outcome(action);
    }

    private String invitation(long eventId, long userId) {
        return jdbc.queryForObject("SELECT response FROM group_event_invitees WHERE event_id = ? AND user_id = ?",
                String.class, eventId, userId);
    }

    private String eventStatus(long eventId) {
        return jdbc.queryForObject("SELECT status FROM group_events WHERE id = ?", String.class, eventId);
    }

    private int count(String sql, Object... args) {
        Integer value = jdbc.queryForObject(sql, Integer.class, args);
        return value == null ? 0 : value;
    }

}
