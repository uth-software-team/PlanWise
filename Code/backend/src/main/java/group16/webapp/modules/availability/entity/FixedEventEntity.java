package group16.webapp.modules.availability.entity;

import group16.webapp.common.entity.AuditableEntity;
import group16.webapp.modules.availability.api.RecurrenceType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;

@Entity
@Table(name = "fixed_events")
public class FixedEventEntity extends AuditableEntity {

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(name = "title", nullable = false, length = 255)
    private String title;

    @Column(name = "note", columnDefinition = "TEXT")
    private String note;

    @Enumerated(EnumType.STRING)
    @Column(name = "recurrence_type", nullable = false, length = 10)
    private RecurrenceType recurrenceType;

    @Column(name = "day_of_week")
    private Short dayOfWeek;

    @Column(name = "start_time")
    private LocalTime startTime;

    @Column(name = "end_time")
    private LocalTime endTime;

    @Column(name = "start_at")
    private Instant startAt;

    @Column(name = "end_at")
    private Instant endAt;

    @Column(name = "effective_from")
    private LocalDate effectiveFrom;

    @Column(name = "effective_until")
    private LocalDate effectiveUntil;

    /** IANA zone of the series (V22). NULL for ONCE/WEEKLY rows written before V22: the owner's current zone applies. */
    @Column(name = "time_zone", length = 64)
    private String timeZone;

    @Column(name = "location", length = 255)
    private String location;

    @Column(name = "url", length = 2048)
    private String url;

    // CUSTOM recurrence (V22); all NULL for ONCE and WEEKLY.
    @Column(name = "rec_unit", length = 8)
    private String recUnit;

    @Column(name = "rec_interval")
    private Integer recInterval;

    /** ISO weekdays, comma separated ("1,3,5"). */
    @Column(name = "rec_weekdays", length = 20)
    private String recWeekdays;

    @Column(name = "rec_month_mode", length = 16)
    private String recMonthMode;

    @Column(name = "rec_month_day")
    private Short recMonthDay;

    @Column(name = "rec_nth")
    private Short recNth;

    @Column(name = "rec_nth_weekday")
    private Short recNthWeekday;

    @Column(name = "rec_end_mode", length = 8)
    private String recEndMode;

    @Column(name = "rec_count")
    private Integer recCount;

    public String getTimeZone() { return timeZone; }
    public void setTimeZone(String timeZone) { this.timeZone = timeZone; }
    public String getLocation() { return location; }
    public void setLocation(String location) { this.location = location; }
    public String getUrl() { return url; }
    public void setUrl(String url) { this.url = url; }
    public String getRecUnit() { return recUnit; }
    public void setRecUnit(String recUnit) { this.recUnit = recUnit; }
    public Integer getRecInterval() { return recInterval; }
    public void setRecInterval(Integer recInterval) { this.recInterval = recInterval; }
    public String getRecWeekdays() { return recWeekdays; }
    public void setRecWeekdays(String recWeekdays) { this.recWeekdays = recWeekdays; }
    public String getRecMonthMode() { return recMonthMode; }
    public void setRecMonthMode(String recMonthMode) { this.recMonthMode = recMonthMode; }
    public Short getRecMonthDay() { return recMonthDay; }
    public void setRecMonthDay(Short recMonthDay) { this.recMonthDay = recMonthDay; }
    public Short getRecNth() { return recNth; }
    public void setRecNth(Short recNth) { this.recNth = recNth; }
    public Short getRecNthWeekday() { return recNthWeekday; }
    public void setRecNthWeekday(Short recNthWeekday) { this.recNthWeekday = recNthWeekday; }
    public String getRecEndMode() { return recEndMode; }
    public void setRecEndMode(String recEndMode) { this.recEndMode = recEndMode; }
    public Integer getRecCount() { return recCount; }
    public void setRecCount(Integer recCount) { this.recCount = recCount; }

    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }

    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }

    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }

    public RecurrenceType getRecurrenceType() { return recurrenceType; }
    public void setRecurrenceType(RecurrenceType recurrenceType) { this.recurrenceType = recurrenceType; }

    public Short getDayOfWeek() { return dayOfWeek; }
    public void setDayOfWeek(Short dayOfWeek) { this.dayOfWeek = dayOfWeek; }

    public LocalTime getStartTime() { return startTime; }
    public void setStartTime(LocalTime startTime) { this.startTime = startTime; }

    public LocalTime getEndTime() { return endTime; }
    public void setEndTime(LocalTime endTime) { this.endTime = endTime; }

    public Instant getStartAt() { return startAt; }
    public void setStartAt(Instant startAt) { this.startAt = startAt; }

    public Instant getEndAt() { return endAt; }
    public void setEndAt(Instant endAt) { this.endAt = endAt; }

    public LocalDate getEffectiveFrom() { return effectiveFrom; }
    public void setEffectiveFrom(LocalDate effectiveFrom) { this.effectiveFrom = effectiveFrom; }

    public LocalDate getEffectiveUntil() { return effectiveUntil; }
    public void setEffectiveUntil(LocalDate effectiveUntil) { this.effectiveUntil = effectiveUntil; }
}