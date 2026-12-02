package group16.webapp.db;

import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.assignment.dto.AssignmentCreateRequest;
import group16.webapp.modules.assignment.service.AssignmentService;
import group16.webapp.support.PgLockCoordinator.Fixture;
import group16.webapp.support.PostgresContainerTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.StreamUtils;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * V18 legacy rules on PostgreSQL 16. The migration has already run on the empty test database, so the data part of
 * V18 (classification, flagging, terminal updates and history backfill; everything from the temporary table on) is
 * executed again, in one transaction, over legacy-shaped rows built with explicit timestamps. Covers terminal and
 * ambiguous membership evidence, overlapping ambiguous and terminal conditions (ambiguous wins), the History
 * backfill that proves only stored facts, and the runtime consequences: an ambiguous row stays ineligible even
 * after a rejoin and never blocks a fresh assignment.
 */
class AssignmentLifecycleMigrationPgTests extends PostgresContainerTest {

    private static final Instant BASE = Instant.now().minus(Duration.ofDays(20)).truncatedTo(java.time.temporal.ChronoUnit.MILLIS);

    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private AssignmentApi assignmentApi;
    @Autowired private AssignmentService assignmentService;

    private Fixture f;
    private long eligible;
    private long rejoined;
    private long inactiveInsideAdmission;
    private long inactiveEarlierAdmission;
    private long equalToJoin;
    private long equalToLeft;
    private long overlap;
    private long noMembership;
    private long createdAfterLeft;
    private long legacyRevoked;
    private long declined;

    private long u(String name) {
        return f.insertUser(name);
    }

    private static Timestamp at(int day) {
        return Timestamp.from(BASE.plus(Duration.ofDays(day)));
    }

    /** One legacy case: a member row (null status = no membership at all) and one assignment with a given age. */
    private long legacy(String name, String membership, int joinedDay, Integer leftDay, String assignmentStatus,
                        int createdDay) {
        long user = u(name);
        if (membership != null) {
            jdbc.update("INSERT INTO group_members (group_id, user_id, role, status, joined_at, left_at) "
                            + "VALUES (?, ?, 'MEMBER', ?, ?, ?)", f.groupId, user, membership, at(joinedDay),
                    leftDay == null ? null : at(leftDay));
        }
        long task = f.groupTask("Legacy " + name, 60);
        String responded = assignmentStatus.equals("PENDING") ? null : "x";
        return jdbc.queryForObject("INSERT INTO task_assignments (task_id, assignee_user_id, assigned_by_user_id, "
                        + "status, responded_at, decline_reason, created_at, updated_at) VALUES (?, ?, ?, ?, "
                        + (responded == null ? "NULL" : "?") + ", ?, ?, ?) RETURNING id", Long.class,
                responded == null
                        ? new Object[] {task, user, f.leader, assignmentStatus,
                                assignmentStatus.equals("DECLINED") ? "No time" : null, at(createdDay), at(createdDay)}
                        : new Object[] {task, user, f.leader, assignmentStatus, at(createdDay),
                                assignmentStatus.equals("DECLINED") ? "No time" : null, at(createdDay), at(createdDay)});
    }

    @BeforeEach
    void seed() {
        f = new Fixture(jdbc).seed();
        // Day numbers are offsets from BASE (20 days ago).
        eligible = legacy("a", "ACTIVE", 0, null, "ACCEPTED", 1);
        rejoined = legacy("b", "ACTIVE", 5, null, "ACCEPTED", 1);
        inactiveInsideAdmission = legacy("c", "INACTIVE", 0, 4, "PENDING", 1);
        inactiveEarlierAdmission = legacy("d", "INACTIVE", 3, 4, "ACCEPTED", 1);
        equalToJoin = legacy("e", "ACTIVE", 1, null, "ACCEPTED", 1);
        equalToLeft = legacy("f", "INACTIVE", 0, 1, "PENDING", 1);
        overlap = legacy("g", "INACTIVE", 1, 4, "PENDING", 1);
        noMembership = legacy("h", null, 0, null, "PENDING", 1);
        createdAfterLeft = legacy("k", "INACTIVE", 0, 4, "PENDING", 6);
        legacyRevoked = legacy("i", "ACTIVE", 0, null, "REVOKED", 1);
        declined = legacy("j", "ACTIVE", 0, null, "DECLINED", 1);
    }

    @AfterEach
    void cleanUp() {
        f.cleanUp();
    }

    private void runV18DataPart() throws Exception {
        String script = StreamUtils.copyToString(new ClassPathResource("db/migration/V18__assignment_lifecycle.sql")
                .getInputStream(), StandardCharsets.UTF_8);
        String dataPart = script.substring(script.indexOf("CREATE TEMPORARY TABLE tmp_legacy_assignment_class"));
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> jdbc.execute(dataPart));
    }

    private Map<String, Object> row(long assignmentId) {
        return jdbc.queryForMap("SELECT status, ended_reason_code, ended_at, legacy_ambiguous, lifecycle_seq "
                + "FROM task_assignments WHERE id = ?", assignmentId);
    }

    @Test
    void provenTransitionsAreWrittenAndAmbiguousRowsAreOnlyFlagged() throws Exception {
        runV18DataPart();

        // Created in the current admission: untouched.
        assertThat(row(eligible)).containsEntry("status", "ACCEPTED").containsEntry("legacy_ambiguous", false)
                .containsEntry("ended_reason_code", null);
        // Rejoin: created before the current admission, end time unknown.
        assertThat(row(rejoined)).containsEntry("status", "REVOKED")
                .containsEntry("ended_reason_code", "MEMBERSHIP_ENDED").containsEntry("ended_at", null);
        // Left inside the admission: the proven left_at.
        assertThat(row(inactiveInsideAdmission)).containsEntry("status", "REVOKED")
                .containsEntry("ended_reason_code", "MEMBERSHIP_ENDED");
        assertThat((Timestamp) row(inactiveInsideAdmission).get("ended_at")).isEqualTo(at(4));
        assertThat(row(inactiveEarlierAdmission)).containsEntry("status", "REVOKED").containsEntry("ended_at", null);

        // Ambiguous evidence has precedence over any inferred termination: flagged, never ended.
        for (long id : List.of(equalToJoin, equalToLeft, overlap, noMembership, createdAfterLeft)) {
            assertThat(row(id)).as("assignment " + id).containsEntry("legacy_ambiguous", true)
                    .containsEntry("ended_reason_code", null);
            assertThat(row(id).get("status")).isIn("PENDING", "ACCEPTED");
        }
    }

    @Test
    void historyBackfillStatesOnlyProvenFacts() throws Exception {
        runV18DataPart();

        // CREATED for every row; ACCEPTED/DECLINED from responded_at; no invented actor or time for a revoke.
        List<Map<String, Object>> revoked = jdbc.queryForList("SELECT seq, event_type, occurred_at, actor_user_id, "
                + "source FROM assignment_history WHERE assignment_id = ? ORDER BY seq", legacyRevoked);
        assertThat(revoked).extracting(r -> r.get("event_type")).containsExactly("CREATED", "ACCEPTED", "REVOKED");
        assertThat(revoked.get(2)).containsEntry("occurred_at", null).containsEntry("actor_user_id", null)
                .containsEntry("source", "BACKFILL");
        assertThat(revoked.get(0).get("occurred_at")).isNotNull();

        assertThat(jdbc.queryForList("SELECT event_type FROM assignment_history WHERE assignment_id = ? ORDER BY seq",
                String.class, declined)).containsExactly("CREATED", "DECLINED");
        assertThat(jdbc.queryForObject("SELECT reason_text FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'DECLINED'", String.class, declined)).isEqualTo("No time");

        // updated_at is not used as the revocation time: the migration leaves the column alone.
        assertThat(jdbc.queryForObject("SELECT occurred_at IS NULL FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'MEMBERSHIP_ENDED'", Boolean.class, rejoined)).isTrue();
        assertThat(jdbc.queryForObject("SELECT occurred_at FROM assignment_history WHERE assignment_id = ? "
                + "AND event_type = 'MEMBERSHIP_ENDED'", Timestamp.class, inactiveInsideAdmission)).isEqualTo(at(4));
        assertThat(row(rejoined)).containsEntry("lifecycle_seq", 3);
    }

    @Test
    void anAmbiguousAssignmentStaysIneligibleAfterRejoinAndNeverBlocksAFreshAssignment() throws Exception {
        runV18DataPart();
        long ambiguousUser = jdbc.queryForObject("SELECT assignee_user_id FROM task_assignments WHERE id = ?",
                Long.class, equalToJoin);
        long ambiguousTask = jdbc.queryForObject("SELECT task_id FROM task_assignments WHERE id = ?", Long.class,
                equalToJoin);

        // Ineligible although the user is an ACTIVE member whose admission matches the row's timestamp.
        assertThat(assignmentApi.acceptedTaskIds(ambiguousUser)).isEmpty();
        // A rejoin (admission reset) does not revive it either.
        long inactiveAmbiguousUser = jdbc.queryForObject("SELECT assignee_user_id FROM task_assignments WHERE id = ?",
                Long.class, overlap);
        jdbc.update("UPDATE group_members SET status = 'ACTIVE', left_at = NULL, joined_at = CURRENT_TIMESTAMP "
                + "WHERE group_id = ? AND user_id = ?", f.groupId, inactiveAmbiguousUser);
        assertThat(assignmentApi.acceptedTaskIds(inactiveAmbiguousUser)).isEmpty();

        // A fresh assignment closes the leftover row under lock, with a recorded reason, and is created.
        long overlapTask = jdbc.queryForObject("SELECT task_id FROM task_assignments WHERE id = ?", Long.class, overlap);
        assignmentService.create(f.leader, new AssignmentCreateRequest(f.member, null, overlapTask));

        assertThat(row(overlap)).containsEntry("status", "REVOKED").containsEntry("ended_reason_code",
                "LEGACY_INELIGIBLE");
        assertThat(f.historyCount(overlap, "LEGACY_INELIGIBLE")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM task_assignments WHERE task_id = ? "
                + "AND status = 'PENDING'", Integer.class, overlapTask)).isEqualTo(1);
        // The same for the ACTIVE-member ambiguity: the task can be reassigned.
        assignmentService.create(f.leader, new AssignmentCreateRequest(f.other, null, ambiguousTask));
        assertThat(row(equalToJoin)).containsEntry("ended_reason_code", "LEGACY_INELIGIBLE");
    }

    @Test
    void anEligibleLegacyAssignmentStillBlocksAReassignment() throws Exception {
        runV18DataPart();
        long task = jdbc.queryForObject("SELECT task_id FROM task_assignments WHERE id = ?", Long.class, eligible);

        String result = group16.webapp.support.PgLockCoordinator.outcome(
                () -> assignmentService.create(f.leader, new AssignmentCreateRequest(f.other, null, task)));

        assertThat(result).isEqualTo("ASSIGNMENT_ALREADY_ACTIVE");
        assertThat(row(eligible)).containsEntry("status", "ACCEPTED");
    }
}
