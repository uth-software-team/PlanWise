package group16.webapp.modules.availability.entity;

import group16.webapp.common.entity.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;

import java.time.Instant;

/**
 * One changed occurrence of a recurring personal event (V22), identified by the instant the series rule generated
 * ({@code originalStartAt}). CANCELLED removes it; OVERRIDE moves it and may replace the text fields (null = inherit).
 */
@Entity
@Table(name = "fixed_event_exceptions")
public class FixedEventExceptionEntity extends BaseEntity {

    public enum Kind { CANCELLED, OVERRIDE }

    @Column(name = "fixed_event_id", nullable = false)
    private Long fixedEventId;

    @Column(name = "original_start_at", nullable = false)
    private Instant originalStartAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "kind", nullable = false, length = 10)
    private Kind kind;

    @Column(name = "start_at")
    private Instant startAt;

    @Column(name = "end_at")
    private Instant endAt;

    @Column(name = "title", length = 255)
    private String title;

    @Column(name = "note", columnDefinition = "TEXT")
    private String note;

    @Column(name = "location", length = 255)
    private String location;

    @Column(name = "url", length = 2048)
    private String url;

    public Long getFixedEventId() { return fixedEventId; }
    public void setFixedEventId(Long fixedEventId) { this.fixedEventId = fixedEventId; }
    public Instant getOriginalStartAt() { return originalStartAt; }
    public void setOriginalStartAt(Instant originalStartAt) { this.originalStartAt = originalStartAt; }
    public Kind getKind() { return kind; }
    public void setKind(Kind kind) { this.kind = kind; }
    public Instant getStartAt() { return startAt; }
    public void setStartAt(Instant startAt) { this.startAt = startAt; }
    public Instant getEndAt() { return endAt; }
    public void setEndAt(Instant endAt) { this.endAt = endAt; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
    public String getLocation() { return location; }
    public void setLocation(String location) { this.location = location; }
    public String getUrl() { return url; }
    public void setUrl(String url) { this.url = url; }
}
