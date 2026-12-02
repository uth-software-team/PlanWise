package group16.webapp.modules.schedule.service;

import static group16.webapp.support.PgLockCoordinator.outcome;
import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.modules.availability.api.RecurrenceType;
import group16.webapp.modules.availability.dto.CalendarResponse;
import group16.webapp.modules.availability.dto.FixedEventRequest;
import group16.webapp.modules.availability.service.CalendarService;
import group16.webapp.modules.availability.service.FixedEventService;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.service.NotificationService;
import group16.webapp.modules.schedule.api.ConflictStatus;
import group16.webapp.modules.schedule.dto.ScheduleConflictResponse;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

/**
 * WP-5 milestone B on PostgreSQL 16: the lifecycle of an owner-scoped conflict. Active occurrences are
 * deduplicated, resolve when the violation is gone, recur as a new occurrence, notify at most once per revalidation
 * that creates one, are never resolved by reading the notification, are readable only by their owner (also after
 * the session left the Calendar), and appear in the owner's Calendar.
 */
class ScheduleConflictLifecyclePgTests extends PostgresContainerTest {

    @Autowired private FixedEventService fixedEventService;
    @Autowired private ScheduleConflictService conflictService;
    @Autowired private CalendarService calendarService;
    @Autowired private NotificationService notificationService;
    @Autowired private NotificationApi notificationApi;
    @Autowired private AssignmentService assignmentService;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;
    private long session;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed();
        long proposal = f.proposal(f.member, "CONFIRMED");
        session = f.session(proposal, f.taskId, f.member, f.assignmentId, Fixture.tomorrowAt(10),
                Fixture.tomorrowAt(11), "CONFIRMED");
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    private FixedEventRequest event(int fromHour, int toHour) {
        return new FixedEventRequest("Busy " + fromHour, null, RecurrenceType.ONCE, null, null, null,
                Fixture.tomorrowAt(fromHour), Fixture.tomorrowAt(toHour), null, null);
    }

    private int rows(String status) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM schedule_conflicts WHERE owner_user_id = ? AND status = ?",
                Integer.class, f.member, status);
    }

    private int conflictNotifications() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM notifications WHERE user_id = ? "
                + "AND type = 'SCHEDULE_CONFLICT'", Integer.class, f.member);
    }

    @Test
    void anOverlapIsRecordedOnceAndRepeatedValidationEmitsNothing() {
        Long overlapping = fixedEventService.createFixedEvent(f.member, event(10, 11)).id();
        assertThat(rows("ACTIVE")).isEqualTo(1);
        assertThat(conflictNotifications()).isEqualTo(1);

        // An unrelated write revalidates the owner again: the active occurrence is kept, nothing new is sent.
        fixedEventService.createFixedEvent(f.member, event(15, 16));
        assertThat(rows("ACTIVE")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_conflicts WHERE owner_user_id = ?",
                Integer.class, f.member)).isEqualTo(1);
        assertThat(conflictNotifications()).isEqualTo(1);
        assertThat(overlapping).isNotNull();
    }

    @Test
    void resolvingThenRecurringCreatesANewOccurrenceAndNotifiesAgain() {
        Long overlapping = fixedEventService.createFixedEvent(f.member, event(10, 11)).id();
        Long firstId = jdbc.queryForObject("SELECT id FROM schedule_conflicts WHERE owner_user_id = ?", Long.class,
                f.member);

        fixedEventService.deleteFixedEvent(f.member, overlapping);
        assertThat(rows("ACTIVE")).isZero();
        assertThat(rows("RESOLVED")).isEqualTo(1);
        assertThat(conflictNotifications()).as("resolving sends nothing").isEqualTo(1);

        fixedEventService.createFixedEvent(f.member, event(10, 11));
        assertThat(rows("ACTIVE")).isEqualTo(1);
        assertThat(rows("RESOLVED")).isEqualTo(1);
        assertThat(conflictNotifications()).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT id FROM schedule_conflicts WHERE owner_user_id = ? AND status = "
                + "'ACTIVE'", Long.class, f.member)).isNotEqualTo(firstId);
    }

    @Test
    void readingTheNotificationNeverResolvesTheConflict() {
        fixedEventService.createFixedEvent(f.member, event(10, 11));
        Long notification = jdbc.queryForObject("SELECT id FROM notifications WHERE user_id = ? "
                + "AND type = 'SCHEDULE_CONFLICT'", Long.class, f.member);

        notificationService.markRead(f.member, notification);
        notificationService.markAllRead(f.member);

        assertThat(rows("ACTIVE")).isEqualTo(1);
        assertThat(rows("RESOLVED")).isZero();
    }

    @Test
    void theNotificationReferencesTheConflictAndOnlyTheOwnerCanReadIt() {
        fixedEventService.createFixedEvent(f.member, event(10, 11));
        Long conflictId = jdbc.queryForObject("SELECT id FROM schedule_conflicts WHERE owner_user_id = ?", Long.class,
                f.member);
        assertThat(jdbc.queryForObject("SELECT reference_id FROM notifications WHERE user_id = ? "
                + "AND type = 'SCHEDULE_CONFLICT'", Long.class, f.member)).isEqualTo(conflictId);

        ScheduleConflictResponse mine = conflictService.get(f.member, conflictId);
        assertThat(mine.status()).isEqualTo(ConflictStatus.ACTIVE);
        assertThat(mine.reasonCode()).isEqualTo("FIXED_EVENT_OVERLAP");
        assertThat(mine.sessionId()).isEqualTo(session);
        assertThat(mine.taskTitle()).isEqualTo("Report");
        assertThat(mine.sessionStartAt()).isEqualTo(Fixture.tomorrowAt(10));

        // The Leader (who assigned the task) and a bystander get 404, not 403, and no schedule data.
        assertThat(outcome(() -> conflictService.get(f.leader, conflictId)))
                .isEqualTo(ErrorCode.RESOURCE_NOT_FOUND.name());
        assertThat(outcome(() -> conflictService.get(f.other, conflictId)))
                .isEqualTo(ErrorCode.RESOURCE_NOT_FOUND.name());
        assertThat(outcome(() -> conflictService.get(f.member, 987654321L)))
                .isEqualTo(ErrorCode.RESOURCE_NOT_FOUND.name());
    }

    @Test
    void aResolvedConflictStaysReadableAfterItsSessionLeftTheCalendar() {
        fixedEventService.createFixedEvent(f.member, event(10, 11));
        Long conflictId = jdbc.queryForObject("SELECT id FROM schedule_conflicts WHERE owner_user_id = ?", Long.class,
                f.member);

        // Revoking the assignment cancels the session, which resolves its conflict.
        assignmentService.revoke(f.leader, f.assignmentId, "Leader decision for the test");

        ScheduleConflictResponse resolved = conflictService.get(f.member, conflictId);
        assertThat(resolved.status()).isEqualTo(ConflictStatus.RESOLVED);
        assertThat(resolved.resolvedAt()).isNotNull();
        assertThat(resolved.sessionStatus().name()).isEqualTo("CANCELLED");
        assertThat(resolved.sessionStartAt()).as("original times are kept").isEqualTo(Fixture.tomorrowAt(10));
        CalendarResponse calendar = calendarService.getCalendar(f.member, Fixture.tomorrowAt(0),
                Fixture.tomorrowAt(0).plus(Duration.ofDays(1)));
        assertThat(calendar.sessions()).isEmpty();
        assertThat(calendar.conflicts()).isEmpty();
    }

    @Test
    void theCalendarCarriesTheActiveConflictsOfTheOwnersSessionsOnly() {
        fixedEventService.createFixedEvent(f.member, event(10, 11));
        Instant from = Fixture.tomorrowAt(0);

        CalendarResponse calendar = calendarService.getCalendar(f.member, from, from.plus(Duration.ofDays(1)));

        assertThat(calendar.sessions()).hasSize(1);
        assertThat(calendar.conflicts()).singleElement().satisfies(c -> {
            assertThat(c.sessionId()).isEqualTo(session);
            assertThat(c.reasonCode()).isEqualTo("FIXED_EVENT_OVERLAP");
            assertThat(c.cause()).isEqualTo("FIXED_EVENT");
        });
        // Another user's calendar never lists it.
        assertThat(calendarService.getCalendar(f.leader, from, from.plus(Duration.ofDays(1))).conflicts()).isEmpty();
    }

    @Test
    void anAdjacentFixedEventIsNotAConflictBecauseRangesAreHalfOpen() {
        fixedEventService.createFixedEvent(f.member, event(11, 12));
        fixedEventService.createFixedEvent(f.member, event(9, 10));

        assertThat(rows("ACTIVE")).isZero();
        assertThat(conflictNotifications()).isZero();
    }

    @Test
    void everyNotificationTypeIsAcceptedByTheDatabase() {
        for (NotificationType type : NotificationType.values()) {
            notificationApi.notifyEvent(f.member, type, "t", "c", "TEST", 1L, "ALL:" + type.name());
        }

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM notifications WHERE user_id = ? AND event_key LIKE "
                + "'ALL:%'", Integer.class, f.member)).isEqualTo(NotificationType.values().length);
    }

    @Test
    void aRevalidationThatFindsNothingToCreateNeverNotifies() {
        List<Long> before = jdbc.queryForList("SELECT id FROM notifications WHERE user_id = ?", Long.class, f.member);

        fixedEventService.createFixedEvent(f.member, event(15, 16));

        assertThat(jdbc.queryForList("SELECT id FROM notifications WHERE user_id = ?", Long.class, f.member))
                .isEqualTo(before);
        assertThat(rows("ACTIVE")).isZero();
    }
}
