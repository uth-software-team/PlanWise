package group16.webapp.modules.availability.service;

import static org.assertj.core.api.Assertions.assertThat;

import group16.webapp.modules.availability.api.RecurrenceType;
import group16.webapp.modules.availability.entity.FixedEventEntity;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;

/** The one occurrence expansion (E1): DST, month ends, nth weekday, end rules and window bounding. */
class FixedEventExpanderTests {

    private static final ZoneId HCM = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final ZoneId NY = ZoneId.of("America/New_York");
    private static final Instant FOREVER = Instant.parse("2035-01-01T00:00:00Z");

    private static Instant at(ZoneId zone, String local) {
        return LocalDateTime.parse(local).atZone(zone).toInstant();
    }

    /** CUSTOM series whose first occurrence is {@code start} - {@code end} (local wall clock in {@code zone}). */
    private static FixedEventEntity series(ZoneId zone, String start, String end, String unit, int interval) {
        FixedEventEntity e = new FixedEventEntity();
        e.setRecurrenceType(RecurrenceType.CUSTOM);
        e.setTimeZone(zone.getId());
        e.setStartAt(at(zone, start));
        e.setEndAt(at(zone, end));
        e.setRecUnit(unit);
        e.setRecInterval(interval);
        e.setRecEndMode("NEVER");
        return e;
    }

    private static List<ZonedDateTime> starts(FixedEventEntity e, ZoneId zone, String from, String to) {
        return FixedEventExpander.expand(e, zone, at(zone, from), at(zone, to)).stream()
                .map(o -> o.start().atZone(zone)).toList();
    }

    @Test
    void weekdaysBetween0800And1700KeepTheirWallClockTimeAcrossWeeks() {
        FixedEventEntity e = series(HCM, "2026-12-07T08:00", "2026-12-07T17:00", "WEEK", 1);
        e.setRecWeekdays("1,2,3,4,5");
        List<ZonedDateTime> week = starts(e, HCM, "2026-12-07T00:00", "2026-12-14T00:00");
        assertThat(week).hasSize(5);
        assertThat(week).allMatch(z -> z.getHour() == 8 && z.getMinute() == 0);
        assertThat(week.get(4).toLocalDate()).isEqualTo(LocalDate.parse("2026-12-11"));
        // A window that starts far after the first occurrence needs no expansion from the beginning.
        assertThat(starts(e, HCM, "2030-06-03T00:00", "2030-06-04T00:00")).hasSize(1);
    }

    @Test
    void everyNDaysAndEveryOtherWeekHonourTheInterval() {
        FixedEventEntity daily = series(HCM, "2026-12-01T09:00", "2026-12-01T10:00", "DAY", 3);
        assertThat(starts(daily, HCM, "2026-12-01T00:00", "2026-12-11T00:00")).extracting(z -> z.getDayOfMonth())
                .containsExactly(1, 4, 7, 10);
        FixedEventEntity biweekly = series(HCM, "2026-12-01T09:00", "2026-12-01T10:00", "WEEK", 2);
        biweekly.setRecWeekdays("2,4");
        assertThat(starts(biweekly, HCM, "2026-12-01T00:00", "2027-01-01T00:00")).extracting(z -> z.getDayOfMonth())
                .containsExactly(1, 3, 15, 17, 29, 31);
    }

    @Test
    void aMonthWithoutTheDaySkipsItAndTheNthWeekdayIsFound() {
        FixedEventEntity day31 = series(HCM, "2026-01-31T09:00", "2026-01-31T10:00", "MONTH", 1);
        day31.setRecMonthMode("DAY_OF_MONTH");
        day31.setRecMonthDay((short) 31);
        assertThat(starts(day31, HCM, "2026-01-01T00:00", "2026-06-01T00:00")).extracting(z -> z.getMonthValue())
                .containsExactly(1, 3, 5);

        FixedEventEntity secondTuesday = series(HCM, "2026-12-08T09:00", "2026-12-08T10:00", "MONTH", 1);
        secondTuesday.setRecMonthMode("NTH_WEEKDAY");
        secondTuesday.setRecNth((short) 2);
        secondTuesday.setRecNthWeekday((short) 2);
        assertThat(starts(secondTuesday, HCM, "2026-12-01T00:00", "2027-03-01T00:00")).extracting(z -> z.getDayOfMonth())
                .containsExactly(8, 12, 9);

        FixedEventEntity lastFriday = series(HCM, "2026-12-25T09:00", "2026-12-25T10:00", "MONTH", 1);
        lastFriday.setRecMonthMode("NTH_WEEKDAY");
        lastFriday.setRecNth((short) -1);
        lastFriday.setRecNthWeekday((short) 5);
        assertThat(starts(lastFriday, HCM, "2026-12-01T00:00", "2027-03-01T00:00")).extracting(z -> z.getDayOfMonth())
                .containsExactly(25, 29, 26);
    }

    @Test
    void aTimeInsideTheSpringForwardGapIsSkippedAndTheFallBackHourUsesTheFirstOffset() {
        FixedEventEntity gap = series(NY, "2027-03-12T02:30", "2027-03-12T03:00", "DAY", 1);
        // 2027-03-14 02:30 does not exist in New York.
        assertThat(starts(gap, NY, "2027-03-12T00:00", "2027-03-16T00:00")).extracting(z -> z.getDayOfMonth())
                .containsExactly(12, 13, 15);

        FixedEventEntity overlap = series(NY, "2026-10-31T01:30", "2026-10-31T02:00", "DAY", 1);
        List<FixedEventExpander.Occurrence> occ = FixedEventExpander.expand(overlap, NY,
                at(NY, "2026-10-31T00:00"), at(NY, "2026-11-03T00:00"));
        assertThat(occ).hasSize(3);
        // 2026-11-01 01:30 happens twice; the first (EDT, -04:00) is used and the key carries that offset.
        assertThat(occ.get(1).start()).isEqualTo(Instant.parse("2026-11-01T05:30:00Z"));
        assertThat(FixedEventExpander.keyOf(occ.get(1).originalStart(), NY)).endsWith("-04:00");
        assertThat(FixedEventExpander.parseKey(FixedEventExpander.keyOf(occ.get(1).originalStart(), NY)))
                .isEqualTo(occ.get(1).originalStart());
    }

    @Test
    void untilIncludesTheEndDateAndCountCountsGeneratedOccurrences() {
        FixedEventEntity until = series(HCM, "2026-12-01T09:00", "2026-12-01T10:00", "DAY", 1);
        until.setRecEndMode("UNTIL");
        until.setEffectiveUntil(LocalDate.parse("2026-12-05"));
        assertThat(starts(until, HCM, "2026-12-01T00:00", "2027-01-01T00:00")).hasSize(5);

        FixedEventEntity count = series(HCM, "2026-01-29T09:00", "2026-01-29T10:00", "MONTH", 1);
        count.setRecMonthMode("DAY_OF_MONTH");
        count.setRecMonthDay((short) 30);
        count.setRecEndMode("COUNT");
        count.setRecCount(3);
        // January 29 is before the first matching date; February has no 30th and is skipped, not counted.
        assertThat(FixedEventExpander.expand(count, HCM, Instant.EPOCH, FOREVER)).hasSize(3);
    }

    @Test
    void noOccurrenceOutsideTheWindowIsReturnedAndKeysAreStable() {
        FixedEventEntity e = series(HCM, "2026-12-01T09:00", "2026-12-01T10:00", "DAY", 1);
        List<FixedEventExpander.Occurrence> a = FixedEventExpander.expand(e, HCM, at(HCM, "2026-12-10T00:00"),
                at(HCM, "2026-12-12T00:00"));
        List<FixedEventExpander.Occurrence> b = FixedEventExpander.expand(e, HCM, at(HCM, "2026-12-11T00:00"),
                at(HCM, "2026-12-13T00:00"));
        assertThat(a).hasSize(2);
        assertThat(a.get(1)).isEqualTo(b.get(0));
        assertThat(FixedEventExpander.generates(e, HCM, a.get(1).originalStart())).isTrue();
        assertThat(FixedEventExpander.generates(e, HCM, a.get(1).originalStart().plusSeconds(60))).isFalse();
        assertThat(FixedEventExpander.countBefore(e, HCM, at(HCM, "2026-12-04T00:00"))).isEqualTo(3);
    }
}
