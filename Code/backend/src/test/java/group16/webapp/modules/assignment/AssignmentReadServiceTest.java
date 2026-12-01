package group16.webapp.modules.assignment;

import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.assignment.api.AssignmentReadApi;
import group16.webapp.modules.assignment.api.AssignmentReadApi.EffectiveAssignment;
import group16.webapp.modules.assignment.api.AssignmentStatus;
import group16.webapp.modules.assignment.entity.TaskAssignment;
import group16.webapp.modules.assignment.repository.TaskAssignmentRepository;
import group16.webapp.modules.assignment.service.impl.AssignmentReadService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/** WP-2b: batch lookup of the effective (PENDING/ACCEPTED) assignment per task. */
@ExtendWith(MockitoExtension.class)
class AssignmentReadServiceTest {

	@Mock
	private TaskAssignmentRepository repository;

	@Test
	void emptyOrNullTaskIdsDoNotQuery() {
		AssignmentReadApi api = new AssignmentReadService(repository);

		assertThat(api.effectiveAssignments(List.of())).isEmpty();
		assertThat(api.effectiveAssignments(null)).isEmpty();
		verify(repository, never()).findByTaskIdInAndStatusIn(any(), any());
	}

	@Test
	void queriesOnlyPendingAndAcceptedInOneCallAndMapsByTask() {
		TaskAssignment pending = new TaskAssignment(1L, 10L, 99L);
		TaskAssignment accepted = new TaskAssignment(2L, 11L, 99L);
		setStatus(accepted, AssignmentStatus.ACCEPTED);
		when(repository.findByTaskIdInAndStatusIn(any(), any())).thenReturn(List.of(pending, accepted));

		Map<Long, EffectiveAssignment> result =
				new AssignmentReadService(repository).effectiveAssignments(List.of(1L, 2L, 3L));

		assertThat(result).containsOnlyKeys(1L, 2L);
		assertThat(result.get(1L)).isEqualTo(new EffectiveAssignment(10L, AssignmentStatus.PENDING));
		assertThat(result.get(2L)).isEqualTo(new EffectiveAssignment(11L, AssignmentStatus.ACCEPTED));
		@SuppressWarnings("unchecked")
		org.mockito.ArgumentCaptor<Collection<AssignmentStatus>> statuses =
				org.mockito.ArgumentCaptor.forClass(Collection.class);
		verify(repository).findByTaskIdInAndStatusIn(any(), statuses.capture());
		assertThat(statuses.getValue()).containsExactlyInAnyOrderElementsOf(
				Set.of(AssignmentStatus.PENDING, AssignmentStatus.ACCEPTED));
		verifyNoMoreInteractions(repository);
	}

	private static void setStatus(TaskAssignment assignment, AssignmentStatus status) {
		try {
			java.lang.reflect.Field f = TaskAssignment.class.getDeclaredField("status");
			f.setAccessible(true);
			f.set(assignment, status);
		} catch (ReflectiveOperationException e) {
			throw new IllegalStateException(e);
		}
	}
}
