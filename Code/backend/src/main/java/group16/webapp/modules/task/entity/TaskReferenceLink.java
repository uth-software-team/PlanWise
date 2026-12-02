package group16.webapp.modules.task.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** One ordered reference link of a task (V19 task_reference_links); {@code position} is the order, from 0. */
@Entity
@Table(name = "task_reference_links")
public class TaskReferenceLink {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "id", nullable = false, updatable = false)
    private Long id;

    @Column(name = "task_id", nullable = false)
    private Long taskId;

    @Column(name = "position", nullable = false)
    private int position;

    @Column(name = "url", nullable = false, length = 2048)
    private String url;

    @Column(name = "label", length = 120)
    private String label;

    protected TaskReferenceLink() {
    }

    public TaskReferenceLink(Long taskId, int position, String url, String label) {
        this.taskId = taskId;
        this.position = position;
        this.url = url;
        this.label = label;
    }

    public Long getId() {
        return id;
    }

    public Long getTaskId() {
        return taskId;
    }

    public int getPosition() {
        return position;
    }

    public String getUrl() {
        return url;
    }

    public String getLabel() {
        return label;
    }
}
