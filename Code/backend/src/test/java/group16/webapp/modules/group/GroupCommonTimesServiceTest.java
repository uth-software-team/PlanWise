package group16.webapp.modules.group;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.availability.api.AvailabilityApi;
import group16.webapp.modules.availability.api.CalendarApi;
import group16.webapp.modules.availability.api.TimeRange;
import group16.webapp.modules.group.api.GroupAccessApi;
import group16.webapp.modules.group.dto.CommonTimesRequest;
import group16.webapp.modules.group.dto.CommonTimesRequest.DailyWindow;
import group16.webapp.modules.group.dto.CommonTimesResponse;
import group16.webapp.modules.group.dto.CommonTimesResponse.AlternativeCluster;
import group16.webapp.modules.group.dto.CommonTimesResponse.ExactResult;
import group16.webapp.modules.group.dto.CommonTimesResponse.Occurrence;
import group16.webapp.modules.group.dto.CommonTimesResponse.OccurrenceKind;
import group16.webapp.modules.group.dto.CommonTimesResponse.ParticipantStatus;
import group16.webapp.modules.group.dto.CommonTimesResponse.Status;
import group16.webapp.modules.group.dto.CommonTimesResponse.TimeStatus;
import group16.webapp.modules.group.service.impl.GroupAvailabilityServiceImpl;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.beans.factory.ObjectProvider;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.stream.LongStream;

/**
 * Common-time search rules with mocked collaborators: exact checks per date (never rounded, zero results kept, DST
 * gap and repeated hour), ranking, clusters, required participants, daily windows, paging, bounds, access order and
 * the single load per member. Real zones, rules and fixed events are covered in {@link GroupCommonTimesControllerTests}.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class GroupCommonTimesServiceTest {

	private static final Long CALLER = 1L;
	private static final Long A = 1L;
	private static final Long B = 2L;
	private static final Long C = 3L;
	private static final Long D = 4L;
	private static final Long GROUP = 10L;
	private static final LocalDate MONDAY = LocalDate.parse("2026-12-07");

	@Mock
	private UserApi userApi;
	@Mock
	private GroupAccessApi groupAccessApi;
	@Mock
	private ObjectProvider<CalendarApi> calendarApiProvider;
	@Mock
	private ObjectProvider<AvailabilityApi> availabilityApiProvider;
	@Mock
	private CalendarApi calendarApi;
	@Mock
	private AvailabilityApi availabilityApi;

	private GroupAvailabilityServiceImpl service;

	@BeforeEach
	void setUp() {
		service = new GroupAvailabilityServiceImpl(userApi, groupAccessApi, calendarApiProvider,
				availabilityApiProvider);
	}

	// ---------- exact checks ----------

	@Test
	void exactTimeIsCheckedOnEachDateAndZeroAvailableResultsAreKept() {
		ready("Etc/UTC", A, B);
		declared(A, utc("2026-12-07T09:00", "2026-12-07T12:00"));

		CommonTimesResponse response = service.findCommonTimes(CALLER, GROUP, exact(MONDAY, MONDAY.plusDays(1), "09:30", A, B));

		assertThat(response.exactTotal()).isEqualTo(2);
		ExactResult monday = response.exactResults().stream()
				.filter(r -> r.date().equals(MONDAY)).findFirst().orElseThrow();
		assertThat(monday.timeStatus()).isEqualTo(TimeStatus.VALID);
		assertThat(monday.localTime()).isEqualTo("09:30");
		assertThat(monday.availableCount()).isEqualTo(1);
		Occurrence occurrence = monday.occurrences().getFirst();
		assertThat(occurrence.startAt()).isEqualTo(Instant.parse("2026-12-07T09:30:00Z"));
		assertThat(occurrence.endAt()).isEqualTo(Instant.parse("2026-12-07T10:30:00Z"));
		assertThat(occurrence.participants()).containsExactly(
				new ParticipantStatus(A, Status.AVAILABLE), new ParticipantStatus(B, Status.UNCONFIRMED));
		ExactResult tuesday = response.exactResults().stream()
				.filter(r -> r.date().equals(MONDAY.plusDays(1))).findFirst().orElseThrow();
		assertThat(tuesday.availableCount()).isZero();
		assertThat(tuesday.occurrences().getFirst().participants())
				.extracting(ParticipantStatus::status).containsOnly(Status.UNCONFIRMED);
	}

	@Test
	void exactTimeIsNeverRoundedToTheFifteenMinuteGrid() {
		ready("Etc/UTC", A);
		declared(A, utc("2026-12-07T09:15", "2026-12-07T12:00"));

		ExactResult result = service.findCommonTimes(CALLER, GROUP, exact(MONDAY, MONDAY, "09:10", A))
				.exactResults().getFirst();

		assertThat(result.occurrences().getFirst().startAt()).isEqualTo(Instant.parse("2026-12-07T09:10:00Z"));
		assertThat(result.availableCount()).isZero();
	}

	@Test
	void exactResultsAreOrderedByDateDistanceThenAvailableCountThenDate() {
		ready("Etc/UTC", A);
		// Available on Monday and Tuesday at 09:00 only.
		declared(A, utc("2026-12-07T09:00", "2026-12-07T10:00"), utc("2026-12-08T09:00", "2026-12-08T10:00"));
		CommonTimesRequest request = new CommonTimesRequest(MONDAY, MONDAY.plusDays(4), 60, List.of(A), null, null,
				LocalTime.parse("09:00"), MONDAY.plusDays(2), null, null, null);

		List<LocalDate> order = service.findCommonTimes(CALLER, GROUP, request).exactResults().stream()
				.map(ExactResult::date).toList();

		// Wednesday (distance 0), Tuesday (1, available) before Thursday (1, not), Monday (2, available) before Friday.
		assertThat(order).containsExactly(MONDAY.plusDays(2), MONDAY.plusDays(1), MONDAY.plusDays(3), MONDAY,
				MONDAY.plusDays(4));
	}

	@Test
	void requiredCoverageIsALabelAndDoesNotMoveAFartherDateAhead() {
		ready("Etc/UTC", A, B);
		declared(A, utc("2026-12-07T09:00", "2026-12-07T10:00"));
		declared(B, utc("2026-12-07T09:00", "2026-12-07T10:00"));
		CommonTimesRequest request = new CommonTimesRequest(MONDAY, MONDAY.plusDays(2), 60, List.of(A, B), List.of(B),
				null, LocalTime.parse("09:00"), MONDAY.plusDays(2), null, null, null);

		List<ExactResult> results = service.findCommonTimes(CALLER, GROUP, request).exactResults();

		assertThat(results.getFirst().date()).isEqualTo(MONDAY.plusDays(2));
		assertThat(results.getFirst().satisfiesRequired()).isFalse();
		assertThat(results.getLast().date()).isEqualTo(MONDAY);
		assertThat(results.getLast().satisfiesRequired()).isTrue();
	}

	@Test
	void nonexistentLocalTimeIsReportedAndNotShifted() {
		ready("America/New_York", A);
		declared(A);
		LocalDate gapDay = LocalDate.parse("2027-03-14");

		ExactResult result = service.findCommonTimes(CALLER, GROUP, exact(gapDay, gapDay, "02:30", A))
				.exactResults().getFirst();

		assertThat(result.timeStatus()).isEqualTo(TimeStatus.NONEXISTENT);
		assertThat(result.occurrences()).isEmpty();
		assertThat(result.availableCount()).isZero();
		assertThat(result.satisfiesRequired()).isFalse();
	}

	@Test
	void repeatedLocalTimeHasTwoOccurrencesTellApartByOffsetAndInstant() {
		ready("America/New_York", A);
		declared(A, new TimeRange(Instant.parse("2026-11-01T06:00:00Z"), Instant.parse("2026-11-01T08:00:00Z")));
		LocalDate fallBack = LocalDate.parse("2026-11-01");

		ExactResult result = service.findCommonTimes(CALLER, GROUP, exact(fallBack, fallBack, "01:30", A))
				.exactResults().getFirst();

		assertThat(result.timeStatus()).isEqualTo(TimeStatus.AMBIGUOUS);
		assertThat(result.occurrences()).extracting(Occurrence::occurrence)
				.containsExactly(OccurrenceKind.FIRST, OccurrenceKind.SECOND);
		assertThat(result.occurrences()).extracting(Occurrence::utcOffset).containsExactly("-04:00", "-05:00");
		assertThat(result.occurrences()).extracting(Occurrence::startAt).containsExactly(
				Instant.parse("2026-11-01T05:30:00Z"), Instant.parse("2026-11-01T06:30:00Z"));
		// Only the second occurrence lies inside the declared hours.
		assertThat(result.occurrences()).extracting(Occurrence::availableCount).containsExactly(0, 1);
		assertThat(result.availableCount()).isEqualTo(1);
	}

	@Test
	void exactTimeThatEndsAfterTheRangeIsReported() {
		ready("Etc/UTC", A);
		declared(A);

		ExactResult result = service.findCommonTimes(CALLER, GROUP, exact(MONDAY, MONDAY, "23:30", A))
				.exactResults().getFirst();

		assertThat(result.timeStatus()).isEqualTo(TimeStatus.EXCEEDS_RANGE);
		assertThat(result.occurrences()).isEmpty();
	}

	@Test
	void withoutAPreferredTimeThereAreNoExactResults() {
		ready("Etc/UTC", A);
		declared(A, utc("2026-12-07T09:00", "2026-12-07T12:00"));

		CommonTimesResponse response = service.findCommonTimes(CALLER, GROUP, plain(MONDAY, MONDAY, 60, A));

		assertThat(response.exactResults()).isEmpty();
		assertThat(response.exactTotal()).isZero();
		assertThat(response.alternativeClusters()).isNotEmpty();
	}

	// ---------- alternatives ----------

	@Test
	void alternativesSplitAroundTheExactTimeAndRankByTimeDistanceOnOneDay() {
		ready("Etc/UTC", A);
		declared(A, utc("2026-12-07T09:00", "2026-12-07T12:00"));

		CommonTimesResponse response = service.findCommonTimes(CALLER, GROUP, exact(MONDAY, MONDAY, "10:00", A));

		assertThat(response.exactResults().getFirst().availableCount()).isEqualTo(1);
		List<AlternativeCluster> clusters = response.alternativeClusters();
		assertThat(clusters).hasSize(2);
		// The exact 10:00 start is not repeated: 09:00-09:45 and 10:15-11:00 are separate clusters.
		assertThat(clusters.get(0).times()).extracting(t -> t.startAt().toString().substring(11, 16))
				.containsExactly("09:00", "09:15", "09:30", "09:45");
		assertThat(clusters.get(1).times()).extracting(t -> t.startAt().toString().substring(11, 16))
				.containsExactly("10:15", "10:30", "10:45", "11:00");
		// Both clusters are 15 minutes away: the earlier best time wins the tie. The best time is the closest one.
		assertThat(clusters.get(0).startAt()).isEqualTo(Instant.parse("2026-12-07T09:45:00Z"));
		assertThat(clusters.get(1).startAt()).isEqualTo(Instant.parse("2026-12-07T10:15:00Z"));
		assertThat(clusters.get(0).times().getFirst().utcOffset()).isEqualTo("+00:00");
	}

	@Test
	void clustersGroupConsecutiveStartsWithTheSameAvailableMembersAndRankByCountWithoutAPreferredTime() {
		ready("Etc/UTC", A, B);
		declared(A, utc("2026-12-07T09:00", "2026-12-07T12:00"));
		declared(B, utc("2026-12-07T10:00", "2026-12-07T12:00"));

		List<AlternativeCluster> clusters = service.findCommonTimes(CALLER, GROUP, plain(MONDAY, MONDAY, 60, A, B))
				.alternativeClusters();

		assertThat(clusters).hasSize(2);
		assertThat(clusters.get(0).availableCount()).isEqualTo(2);
		assertThat(clusters.get(0).times()).hasSize(5); // 10:00 .. 11:00
		assertThat(clusters.get(1).availableCount()).isEqualTo(1);
		assertThat(clusters.get(1).times()).hasSize(4); // 09:00 .. 09:45
		assertThat(clusters.get(1).participants()).containsExactly(
				new ParticipantStatus(A, Status.AVAILABLE), new ParticipantStatus(B, Status.UNCONFIRMED));
	}

	@Test
	void clusterSatisfyingEveryRequiredParticipantComesFirstEvenWithFewerMembers() {
		ready("Etc/UTC", A, B, C, D);
		declared(A, utc("2026-12-07T09:00", "2026-12-07T12:00"));
		declared(C, utc("2026-12-07T09:00", "2026-12-07T10:00"));
		declared(D, utc("2026-12-07T09:00", "2026-12-07T10:00"));
		declared(B, utc("2026-12-07T11:00", "2026-12-07T12:00"));
		CommonTimesRequest request = new CommonTimesRequest(MONDAY, MONDAY, 60, List.of(A, B, C, D), List.of(B), null,
				null, null, null, null, null);

		List<AlternativeCluster> clusters = service.findCommonTimes(CALLER, GROUP, request).alternativeClusters();

		assertThat(clusters.getFirst().satisfiesRequired()).isTrue();
		assertThat(clusters.getFirst().availableCount()).isEqualTo(2);
		assertThat(clusters.stream().filter(c -> !c.satisfiesRequired())).isNotEmpty();
		assertThat(clusters.stream().filter(c -> !c.satisfiesRequired()).findFirst().orElseThrow().availableCount())
				.isEqualTo(3);
	}

	@Test
	void multiDayAlternativesRankByDateDistanceThenTimeThenCount() {
		ready("Etc/UTC", A);
		declared(A, utc("2026-12-07T09:00", "2026-12-07T12:00"), utc("2026-12-08T09:00", "2026-12-08T12:00"),
				utc("2026-12-09T09:00", "2026-12-09T12:00"));
		CommonTimesRequest request = new CommonTimesRequest(MONDAY, MONDAY.plusDays(2), 60, List.of(A), null, null,
				LocalTime.parse("10:00"), MONDAY.plusDays(1), null, null, null);

		List<AlternativeCluster> clusters = service.findCommonTimes(CALLER, GROUP, request).alternativeClusters();

		assertThat(clusters).hasSize(5); // one page; six clusters in total
		// Tuesday (the preferred date) first, then Monday before Wednesday (same distance, earlier start).
		assertThat(clusters.get(0).startAt().toString()).startsWith("2026-12-08");
		assertThat(clusters.get(1).startAt().toString()).startsWith("2026-12-08");
		assertThat(clusters.get(2).startAt().toString()).startsWith("2026-12-07");
		assertThat(clusters.get(4).startAt().toString()).startsWith("2026-12-09");
	}

	@Test
	void dailyWindowsLimitAlternativesUntilOutsideWindowsAreRequested() {
		ready("Etc/UTC", A);
		declared(A, utc("2026-12-07T08:00", "2026-12-07T18:00"));
		List<DailyWindow> windows = List.of(new DailyWindow(LocalTime.parse("09:00"), LocalTime.parse("10:00")));

		CommonTimesRequest inside = new CommonTimesRequest(MONDAY, MONDAY, 60, List.of(A), null, windows, null, null,
				null, null, null);
		CommonTimesRequest outside = new CommonTimesRequest(MONDAY, MONDAY, 60, List.of(A), null, windows, null, null,
				true, null, null);

		List<AlternativeCluster> limited = service.findCommonTimes(CALLER, GROUP, inside).alternativeClusters();
		assertThat(limited).hasSize(1);
		assertThat(limited.getFirst().times()).hasSize(1);
		assertThat(limited.getFirst().startAt()).isEqualTo(Instant.parse("2026-12-07T09:00:00Z"));
		assertThat(service.findCommonTimes(CALLER, GROUP, outside).alternativeClusters().getFirst().times().size())
				.isGreaterThan(30);
	}

	@Test
	void overlappingAndAdjacentDailyWindowsAreMerged() {
		ready("Etc/UTC", A);
		declared(A, utc("2026-12-07T08:00", "2026-12-07T18:00"));
		List<DailyWindow> windows = List.of(
				new DailyWindow(LocalTime.parse("10:00"), LocalTime.parse("11:00")),
				new DailyWindow(LocalTime.parse("09:00"), LocalTime.parse("10:00")));

		List<AlternativeCluster> clusters = service.findCommonTimes(CALLER, GROUP,
				new CommonTimesRequest(MONDAY, MONDAY, 60, List.of(A), null, windows, null, null, null, null, null))
				.alternativeClusters();

		// A 60-minute slot may start at 09:00 .. 10:00 and cross the former window edge.
		assertThat(clusters.getFirst().times()).hasSize(5);
	}

	@Test
	void pagesHaveSevenExactResultsAndFiveClusters() {
		ready("Etc/UTC", A);
		List<TimeRange> days = new ArrayList<>();
		for (int i = 0; i < 10; i++) {
			days.add(utc("2026-12-" + String.format("%02d", 7 + i) + "T09:00", "2026-12-" + String.format("%02d", 7 + i) + "T12:00"));
		}
		declared(A, days.toArray(new TimeRange[0]));
		CommonTimesRequest first = new CommonTimesRequest(MONDAY, MONDAY.plusDays(9), 60, List.of(A), null, null,
				LocalTime.parse("09:00"), null, null, 0, 0);
		CommonTimesRequest second = new CommonTimesRequest(MONDAY, MONDAY.plusDays(9), 60, List.of(A), null, null,
				LocalTime.parse("09:00"), null, null, 1, 1);

		CommonTimesResponse page0 = service.findCommonTimes(CALLER, GROUP, first);
		CommonTimesResponse page1 = service.findCommonTimes(CALLER, GROUP, second);

		assertThat(page0.exactTotal()).isEqualTo(10);
		assertThat(page0.exactResults()).hasSize(7);
		assertThat(page1.exactResults()).hasSize(3);
		assertThat(page1.exactPage()).isEqualTo(1);
		assertThat(page0.alternativeTotal()).isEqualTo(10);
		assertThat(page0.alternativeClusters()).hasSize(5);
		assertThat(page1.alternativeClusters()).hasSize(5);
		assertThat(page0.alternativeClusters().getFirst().startAt())
				.isNotEqualTo(page1.alternativeClusters().getFirst().startAt());
	}

	@Test
	void sameInputGivesTheSameOrderEveryTime() {
		ready("Etc/UTC", A, B);
		declared(A, utc("2026-12-07T09:00", "2026-12-07T12:00"), utc("2026-12-08T09:00", "2026-12-08T12:00"));
		declared(B, utc("2026-12-07T09:00", "2026-12-07T12:00"), utc("2026-12-08T09:00", "2026-12-08T12:00"));
		CommonTimesRequest request = new CommonTimesRequest(MONDAY, MONDAY.plusDays(1), 60, List.of(B, A), null, null,
				LocalTime.parse("10:30"), null, null, null, null);

		assertThat(service.findCommonTimes(CALLER, GROUP, request))
				.isEqualTo(service.findCommonTimes(CALLER, GROUP, request));
	}

	// ---------- load, bounds, access ----------

	@Test
	void thirtyDaySearchWithALargeRosterLoadsEachMemberOnce() {
		List<Long> ids = LongStream.rangeClosed(1, 200).boxed().toList();
		activeCaller("Etc/UTC");
		when(groupAccessApi.memberIds(GROUP)).thenReturn(ids);
		when(calendarApiProvider.getIfAvailable()).thenReturn(calendarApi);
		when(availabilityApiProvider.getIfAvailable()).thenReturn(availabilityApi);
		when(availabilityApi.hasActiveRule(any())).thenReturn(true);
		List<TimeRange> workdays = new ArrayList<>();
		List<TimeRange> meetings = new ArrayList<>();
		for (int i = 0; i < 30; i++) {
			LocalDate day = MONDAY.plusDays(i);
			workdays.add(utc(day + "T08:00", day + "T18:00"));
			meetings.add(utc(day + "T10:00", day + "T11:00"));
		}
		when(availabilityApi.availableIntervals(any(), any(), any())).thenReturn(workdays);
		when(calendarApi.busyIntervals(any(), any(), any())).thenReturn(meetings);
		CommonTimesRequest request = new CommonTimesRequest(MONDAY, MONDAY.plusDays(29), 60, ids, List.of(1L, 2L), null,
				LocalTime.parse("09:00"), MONDAY.plusDays(10), null, null, null);

		CommonTimesResponse response = assertTimeoutPreemptively(Duration.ofSeconds(20),
				() -> service.findCommonTimes(CALLER, GROUP, request));

		assertThat(response.exactTotal()).isEqualTo(30);
		assertThat(response.exactResults()).hasSize(7);
		assertThat(response.exactResults().getFirst().availableCount()).isEqualTo(200);
		assertThat(response.participantCount()).isEqualTo(200);
		Instant windowStart = Instant.parse("2026-12-07T00:00:00Z");
		Instant windowEnd = windowStart.plus(Duration.ofDays(30));
		verify(calendarApi, times(200)).busyIntervals(any(), eq(windowStart), eq(windowEnd));
		verify(availabilityApi, times(200)).hasActiveRule(any());
		verify(availabilityApi, times(200)).availableIntervals(any(), eq(windowStart), eq(windowEnd));
	}

	@Test
	void thirtyDaysAreAcceptedAndThirtyOneAreRejected() {
		ready("Etc/UTC", A);
		declared(A);

		assertThat(service.findCommonTimes(CALLER, GROUP, plain(MONDAY, MONDAY.plusDays(29), 60, A))).isNotNull();
		assertError(() -> service.findCommonTimes(CALLER, GROUP, plain(MONDAY, MONDAY.plusDays(30), 60, A)),
				ErrorCode.INVALID_TIME_RANGE);
		assertError(() -> service.findCommonTimes(CALLER, GROUP, plain(MONDAY, MONDAY.minusDays(1), 60, A)),
				ErrorCode.INVALID_TIME_RANGE);
	}

	@Test
	void invalidShapesAreRejectedBeforeGroupAccess() {
		activeCaller("Etc/UTC");

		assertError(() -> service.findCommonTimes(CALLER, GROUP, new CommonTimesRequest(MONDAY, MONDAY, 60,
				List.of(A), List.of(B), null, null, null, null, null, null)), ErrorCode.INVALID_INPUT);
		assertError(() -> service.findCommonTimes(CALLER, GROUP, new CommonTimesRequest(MONDAY, MONDAY, 60,
				List.of(A), null, null, null, MONDAY.plusDays(1), null, null, null)), ErrorCode.INVALID_INPUT);
		assertError(() -> service.findCommonTimes(CALLER, GROUP, new CommonTimesRequest(MONDAY, MONDAY, 60,
				List.of(A), null, List.of(new DailyWindow(LocalTime.parse("10:00"), LocalTime.parse("09:00"))), null,
				null, null, null, null)), ErrorCode.INVALID_INPUT);
		assertError(() -> service.findCommonTimes(CALLER, GROUP, new CommonTimesRequest(MONDAY, MONDAY, 60,
				List.of(A), null, null, LocalTime.parse("09:00:30"), null, null, null, null)), ErrorCode.INVALID_INPUT);
		verifyNoInteractions(groupAccessApi, calendarApiProvider, availabilityApiProvider);
	}

	@Test
	void inactiveCallerGets401BeforeAnyOtherCheck() {
		when(userApi.findById(CALLER)).thenReturn(Optional.of(
				new UserSummary(CALLER, "c@example.com", "C", null, false)));

		assertError(() -> service.findCommonTimes(CALLER, GROUP, plain(MONDAY, MONDAY, 60, A)), ErrorCode.UNAUTHENTICATED);
		verifyNoInteractions(groupAccessApi, calendarApiProvider, availabilityApiProvider);
	}

	@Test
	void callerWhoIsNotAnActiveMemberIsForbiddenAndNothingIsLoaded() {
		activeCaller("Etc/UTC");
		doThrow(new AppException(ErrorCode.FORBIDDEN)).when(groupAccessApi).requireMember(GROUP, CALLER);

		assertError(() -> service.findCommonTimes(CALLER, GROUP, plain(MONDAY, MONDAY, 60, A)), ErrorCode.FORBIDDEN);
		verify(groupAccessApi, never()).memberIds(GROUP);
		verifyNoInteractions(calendarApiProvider, availabilityApiProvider);
	}

	@Test
	void anyForeignOrFormerMemberIdRejectsTheWholeRequestWithoutLoadingAnything() {
		activeCaller("Etc/UTC");
		when(groupAccessApi.memberIds(GROUP)).thenReturn(List.of(A, B));

		assertThatThrownBy(() -> service.findCommonTimes(CALLER, GROUP, plain(MONDAY, MONDAY, 60, A, 99L)))
				.isInstanceOfSatisfying(AppException.class, e -> {
					assertThat(e.getErrorCode()).isEqualTo(ErrorCode.INVALID_INPUT);
					assertThat(e.getData()).isEqualTo(java.util.Map.of("participantIds",
							"Every participant must be an active member of the group"));
				});
		verifyNoInteractions(calendarApiProvider, availabilityApiProvider);
	}

	@Test
	void duplicateIdsCountOnceAndEachMemberIsLoadedOnce() {
		ready("Etc/UTC", A, B);
		declared(A, utc("2026-12-07T09:00", "2026-12-07T10:00"));
		declared(B, utc("2026-12-07T09:00", "2026-12-07T10:00"));

		CommonTimesResponse response = service.findCommonTimes(CALLER, GROUP, plain(MONDAY, MONDAY, 60, A, A, B, A, B));

		assertThat(response.participantCount()).isEqualTo(2);
		verify(calendarApi, times(1)).busyIntervals(eq(A), any(), any());
		verify(availabilityApi, times(1)).hasActiveRule(A);
	}

	@Test
	void missingProviderIs501() {
		activeCaller("Etc/UTC");
		when(groupAccessApi.memberIds(GROUP)).thenReturn(List.of(A));
		when(calendarApiProvider.getIfAvailable()).thenReturn(calendarApi);
		when(availabilityApiProvider.getIfAvailable()).thenReturn(null);

		assertError(() -> service.findCommonTimes(CALLER, GROUP, plain(MONDAY, MONDAY, 60, A)), ErrorCode.NOT_IMPLEMENTED);
	}

	// ---------- helpers ----------

	private void ready(String zone, Long... members) {
		activeCaller(zone);
		when(groupAccessApi.memberIds(GROUP)).thenReturn(List.of(members));
		when(calendarApiProvider.getIfAvailable()).thenReturn(calendarApi);
		when(availabilityApiProvider.getIfAvailable()).thenReturn(availabilityApi);
	}

	private void activeCaller(String zone) {
		when(userApi.findById(CALLER)).thenReturn(Optional.of(new UserSummary(CALLER, "c@example.com", "C", zone, true)));
	}

	/** The member has an active rule and these declared ranges (no ranges: a rule that never matches). */
	private void declared(Long user, TimeRange... ranges) {
		when(availabilityApi.hasActiveRule(user)).thenReturn(true);
		when(availabilityApi.availableIntervals(eq(user), any(), any())).thenReturn(List.of(ranges));
	}

	private static CommonTimesRequest plain(LocalDate start, LocalDate end, int minutes, Long... ids) {
		return new CommonTimesRequest(start, end, minutes, List.of(ids), null, null, null, null, null, null, null);
	}

	private static CommonTimesRequest exact(LocalDate start, LocalDate end, String time, Long... ids) {
		return new CommonTimesRequest(start, end, 60, List.of(ids), null, null, LocalTime.parse(time), null, null, null,
				null);
	}

	private static TimeRange utc(String from, String to) {
		return new TimeRange(Instant.parse(from + ":00Z"), Instant.parse(to + ":00Z"));
	}

	private static void assertError(org.assertj.core.api.ThrowableAssert.ThrowingCallable call, ErrorCode code) {
		assertThatThrownBy(call).isInstanceOfSatisfying(AppException.class,
				e -> assertThat(e.getErrorCode()).isEqualTo(code));
	}
}
