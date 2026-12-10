package group16.webapp.modules.schedule.service;

import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.auth.dto.ProfileUpdateRequest;
import group16.webapp.modules.auth.service.ProfileService;
import group16.webapp.modules.availability.dto.AvailabilityRuleRequest;
import group16.webapp.modules.availability.dto.CalendarResponse;
import group16.webapp.modules.availability.service.AvailabilityService;
import group16.webapp.modules.availability.service.CalendarService;
import group16.webapp.modules.schedule.api.ConflictStatus;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;

/**
 * QA v1.0.0 BUG-08 (backend part) on PostgreSQL 16: a CONFIRMED session's OUTSIDE_AVAILABILITY conflict follows the
 * owner's availability rules. Narrowing (update, deactivate, delete) opens an ACTIVE conflict that the Calendar lists;
 * widening again (update, reactivate, create) resolves it and the Calendar drops it; narrowing again opens a new
 * occurrence. Availability is the union of the active rules, so creating a rule can only widen it.
 * SCH-PW: available time is the rules cut to the owner's planning window, so a profile change of the window opens and
 * resolves the same conflict (cause AVAILABILITY).
 */
class AvailabilityConflictLifecyclePgTests extends PostgresContainerTest {

    private static final LocalTime DAY_START = LocalTime.of(0, 0);
    private static final LocalTime DAY_END = LocalTime.of(23, 59);

    @Autowired private AvailabilityService availabilityService;
    @Autowired private ScheduleConflictService conflictService;
    @Autowired private CalendarService calendarService;
    @Autowired private ProfileService profileService;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;
    private long session;
    private int day;
    private long dayRule;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed(); // the member is available 00:00-23:59 on every day
        long proposal = f.proposal(f.member, "CONFIRMED");
        session = f.session(proposal, f.taskId, f.member, f.assignmentId, Fixture.tomorrowAt(10),
                Fixture.tomorrowAt(11), "CONFIRMED");
        day = LocalDate.now(Fixture.ZONE).plusDays(1).getDayOfWeek().getValue();
        dayRule = jdbc.queryForObject("SELECT id FROM availability_rules WHERE user_id = ? AND day_of_week = ?",
                Long.class, f.member, day);
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    private AvailabilityRuleRequest rule(int dayOfWeek, int fromHour, int toHour, Boolean active) {
        return new AvailabilityRuleRequest(dayOfWeek, LocalTime.of(fromHour, 0), LocalTime.of(toHour, 0), active);
    }

    private AvailabilityRuleRequest wholeDay(Boolean active) {
        return new AvailabilityRuleRequest(day, DAY_START, DAY_END, active);
    }

    private int rows(String status) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM schedule_conflicts WHERE owner_user_id = ? AND status = ?",
                Integer.class, f.member, status);
    }

    private Long activeConflictId() {
        return jdbc.queryForObject("SELECT id FROM schedule_conflicts WHERE owner_user_id = ? AND status = 'ACTIVE'",
                Long.class, f.member);
    }

    private CalendarResponse calendar() {
        Instant from = Fixture.tomorrowAt(0);
        return calendarService.getCalendar(f.member, from, from.plus(Duration.ofDays(1)));
    }

    private void assertOneActiveOutsideAvailability() {
        assertThat(rows("ACTIVE")).isEqualTo(1);
        assertThat(conflictService.get(f.member, activeConflictId()).reasonCode()).isEqualTo("OUTSIDE_AVAILABILITY");
        assertThat(calendar().conflicts()).singleElement().satisfies(c -> {
            assertThat(c.sessionId()).isEqualTo(session);
            assertThat(c.reasonCode()).isEqualTo("OUTSIDE_AVAILABILITY");
            assertThat(c.cause()).isEqualTo("AVAILABILITY");
        });
    }

    private void assertResolved(int resolvedRows) {
        assertThat(rows("ACTIVE")).isZero();
        assertThat(rows("RESOLVED")).isEqualTo(resolvedRows);
        assertThat(calendar().conflicts()).isEmpty();
        assertThat(calendar().sessions()).as("the session stays CONFIRMED").hasSize(1);
    }

    @Test
    void narrowingTheRuleOpensAConflictAndWideningItAgainResolvesIt() {
        assertThat(rows("ACTIVE")).isZero();

        availabilityService.updateRule(f.member, dayRule, rule(day, 12, 18, null));
        assertOneActiveOutsideAvailability();
        Long first = activeConflictId();

        availabilityService.updateRule(f.member, dayRule, wholeDay(null));
        assertResolved(1);
        assertThat(conflictService.get(f.member, first).status()).isEqualTo(ConflictStatus.RESOLVED);
        assertThat(conflictService.get(f.member, first).resolvedAt()).isNotNull();

        // Narrowing again opens a new occurrence; the resolved one stays resolved.
        availabilityService.updateRule(f.member, dayRule, rule(day, 12, 18, null));
        assertOneActiveOutsideAvailability();
        assertThat(activeConflictId()).isNotEqualTo(first);
        assertThat(rows("RESOLVED")).isEqualTo(1);
    }

    @Test
    void deactivatingTheRuleOpensAConflictAndReactivatingItResolvesIt() {
        availabilityService.updateRule(f.member, dayRule, wholeDay(false));
        assertOneActiveOutsideAvailability();

        availabilityService.updateRule(f.member, dayRule, wholeDay(true));
        assertResolved(1);
    }

    @Test
    void deletingTheRuleOpensAConflictAndOnlyARuleCoveringTheSessionResolvesIt() {
        availabilityService.deleteRule(f.member, dayRule);
        assertOneActiveOutsideAvailability();
        Long first = activeConflictId();

        // A new rule that does not cover 10:00-11:00 keeps the same occurrence active.
        availabilityService.createRule(f.member, rule(day, 12, 13, null));
        assertOneActiveOutsideAvailability();
        assertThat(activeConflictId()).isEqualTo(first);

        availabilityService.createRule(f.member, rule(day, 9, 12, null));
        assertResolved(1);
    }

    @Test
    void anotherUsersAvailabilityWritesNeverTouchTheOwnersConflict() {
        availabilityService.updateRule(f.member, dayRule, rule(day, 12, 18, null));
        Long first = activeConflictId();

        Long othersRule = availabilityService.createRule(f.other, rule(day, 0, 23, null)).id();
        availabilityService.updateRule(f.other, othersRule, rule(day, 8, 9, null));
        availabilityService.deleteRule(f.other, othersRule);

        assertOneActiveOutsideAvailability();
        assertThat(activeConflictId()).isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_conflicts WHERE owner_user_id = ?",
                Integer.class, f.other)).isZero();
    }

    private void saveWindow(int fromHour, int toHour) {
        profileService.update(f.member, new ProfileUpdateRequest("Lifecycle", Fixture.ZONE.getId(),
                LocalTime.of(fromHour, 0), LocalTime.of(toHour, 0)));
    }

    @Test
    void narrowingThePlanningWindowOpensAConflictAndWideningItResolvesIt() {
        // The session (10:00-11:00) is inside the default window 08:00-18:00.
        saveWindow(8, 18);
        assertThat(rows("ACTIVE")).as("an unchanged window re-checks nothing").isZero();

        saveWindow(12, 18);
        assertOneActiveOutsideAvailability();
        Long first = activeConflictId();

        saveWindow(9, 12);
        assertResolved(1);
        assertThat(conflictService.get(f.member, first).status()).isEqualTo(ConflictStatus.RESOLVED);
    }
}
