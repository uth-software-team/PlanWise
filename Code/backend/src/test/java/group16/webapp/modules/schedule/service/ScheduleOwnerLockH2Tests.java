package group16.webapp.modules.schedule.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import group16.webapp.modules.schedule.repository.ScheduleOwnerLockRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.util.Arrays;
import java.util.List;

/**
 * The owner lock on H2 (PostgreSQL mode, the default test profile): the same statements as PostgreSQL create the row
 * on first use and lock it again later; the PostgreSQL behavior with concurrency is in
 * {@code ConfirmVsSourceWritersPgTests}. The H2 database is shared with other tests, so only the rows of these
 * test-only owner ids are checked.
 */
@SpringBootTest
@ActiveProfiles("test")
class ScheduleOwnerLockH2Tests {

	@Autowired private ScheduleOwnerLockService lockService;
	@Autowired private ScheduleOwnerLockRepository repository;

	@Test
	@Transactional
	void theRowIsCreatedOnFirstUseAndLockingAgainKeepsOne() {
		assertThat(repository.findById(424_242L)).isEmpty();
		long before = repository.count();

		lockService.lock(List.of(424_242L));
		lockService.lock(List.of(424_242L, 424_242L));

		assertThat(repository.count()).isEqualTo(before + 1);
		assertThat(repository.findById(424_242L)).isPresent();
	}

	@Test
	@Transactional
	void severalOwnersAreLockedAndNullsAreIgnored() {
		lockService.lock(Arrays.asList(424_243L, null, 424_244L, 424_243L));
		lockService.lock(null);

		assertThat(repository.findById(424_243L)).isPresent();
		assertThat(repository.findById(424_244L)).isPresent();
	}

	@Test
	void lockingWithoutATransactionIsRejected() {
		assertThatThrownBy(() -> lockService.lock(List.of(1L)))
				.isInstanceOf(org.springframework.transaction.IllegalTransactionStateException.class);
	}
}
