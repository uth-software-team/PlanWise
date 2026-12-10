package group16.webapp.modules.schedule.service;

import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.schedule.api.UnscheduledReason;
import group16.webapp.modules.schedule.dto.GenerateScheduleRequest;
import group16.webapp.modules.schedule.dto.ProposalBatchResponse;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Duration;
import java.time.Instant;

/**
 * SCH-PW on PostgreSQL 16 (real modules): Generate places work only in availability ∩ planning window (demo flow 3,
 * step 3.7). The fixture member is available 00:00-23:59 every day and has one ACCEPTED 120-minute group task.
 */
class PlanningWindowGeneratePgTests extends PostgresContainerTest {

    @Autowired private ScheduleService scheduleService;
    @Autowired private JdbcTemplate jdbc;

    private Fixture f;

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed();
        jdbc.update("UPDATE tasks SET deadline = CURRENT_TIMESTAMP + INTERVAL '7 days' WHERE id = ?", f.taskId);
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    private void window(String start, String end) {
        jdbc.update("UPDATE users SET planning_start = CAST(? AS TIME), planning_end = CAST(? AS TIME) WHERE id = ?",
                start, end, f.member);
    }

    /** Generate over tomorrow and the day after (local days of the fixture zone). */
    private ProposalBatchResponse generate() {
        Instant from = Fixture.tomorrowAt(0);
        return scheduleService.generateProposal(f.member,
                new GenerateScheduleRequest(from, from.plus(Duration.ofDays(2)), null));
    }

    @Test
    void theSessionStartsAtTheWindowStartNotAtMidnight() {
        window("08:00", "18:00");

        ProposalBatchResponse proposal = generate();

        assertThat(proposal.sessions()).singleElement().satisfies(s -> {
            assertThat(s.startAt()).isEqualTo(Fixture.tomorrowAt(8));
            assertThat(s.endAt()).isEqualTo(Fixture.tomorrowAt(10));
        });
    }

    @Test
    void anEveningWindowPlacesTheSessionInTheEvening() {
        window("20:00", "22:00");

        ProposalBatchResponse proposal = generate();

        assertThat(proposal.sessions()).singleElement().satisfies(s -> {
            assertThat(s.startAt()).isEqualTo(Fixture.tomorrowAt(20));
            assertThat(s.endAt()).isEqualTo(Fixture.tomorrowAt(22));
        });
    }

    @Test
    void aWindowShorterThanTheTaskLeavesItUnscheduled() {
        window("09:00", "10:00"); // 60 minutes a day, the task needs one 120-minute session (BR-08)

        ProposalBatchResponse proposal = generate();

        assertThat(proposal.sessions()).isEmpty();
        assertThat(proposal.unscheduledTasks()).singleElement().satisfies(u -> {
            assertThat(u.taskId()).isEqualTo(f.taskId);
            assertThat(u.reason()).isEqualTo(UnscheduledReason.INSUFFICIENT_TIME);
        });
    }
}
