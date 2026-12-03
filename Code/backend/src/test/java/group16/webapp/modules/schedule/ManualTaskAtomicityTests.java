package group16.webapp.modules.schedule;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.reset;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import group16.webapp.modules.schedule.domain.ScheduleSession;
import group16.webapp.modules.schedule.repository.ScheduleSessionRepository;
import group16.webapp.support.AuthenticatedMvcTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.time.LocalDate;
import java.time.ZoneId;

/** E1 gate: when the session cannot be saved, the task created in the same transaction is rolled back too. */
class ManualTaskAtomicityTests extends AuthenticatedMvcTest {

	private static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

	@MockitoSpyBean private ScheduleSessionRepository sessionRepository;
	@Autowired private JdbcTemplate jdbc;

	@AfterEach
	void cleanUp() {
		reset(sessionRepository);
		jdbc.update("DELETE FROM schedule_sessions");
		jdbc.update("DELETE FROM tasks");
	}

	@Test
	void aFailingSessionSaveRollsTheNewTaskBack() throws Exception {
		doThrow(new IllegalStateException("simulated failure")).when(sessionRepository).saveAndFlush(any(ScheduleSession.class));
		LocalDate day = LocalDate.now(ZONE).plusDays(3);
		callAuthenticated(HttpMethod.POST, "/v1/schedules/manual-tasks",
				"{\"task\":{\"title\":\"Atomic\",\"priority\":\"HIGH\",\"category\":\"STUDY\","
						+ "\"estimatedDurationMinutes\":45},\"startAt\":\"" + day.atTime(9, 0).atZone(ZONE).toInstant()
						+ "\",\"endAt\":\"" + day.atTime(10, 0).atZone(ZONE).toInstant() + "\"}")
				.andExpect(status().is5xxServerError());
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tasks WHERE title = 'Atomic'", Integer.class)).isZero();
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM schedule_sessions", Integer.class)).isZero();
	}
}
