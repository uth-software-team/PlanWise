package group16.webapp.modules.reminder.service;

import group16.webapp.common.util.DeadlineClassifier;
import group16.webapp.modules.assignment.api.AssignmentApi;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import group16.webapp.modules.notification.api.NotificationApi;
import group16.webapp.modules.notification.api.NotificationType;
import group16.webapp.modules.reminder.config.ReminderProperties;
import group16.webapp.modules.reminder.repository.ReminderCandidateQuery;
import group16.webapp.modules.reminder.repository.ReminderCandidateQuery.Candidate;
import group16.webapp.modules.reminder.repository.ReminderCandidateQuery.Phase;
import group16.webapp.modules.reminder.repository.ReminderJobStateRepository;
import group16.webapp.modules.task.api.TaskApi;
import group16.webapp.modules.task.api.TaskStatus;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * The deadline reminder run (WP-6b). One run scans UPCOMING candidates, then OVERDUE ones, in bounded, stable
 * batches, and handles each candidate in its own transaction:
 * <ol>
 *   <li>lock, in the project lock order: the group FOR SHARE and the effective assignment FOR SHARE (group task),
 *       then the task row FOR SHARE;</li>
 *   <li>recheck everything that decides the outcome from the locked rows: the task still exists, is TODO or
 *       IN_PROGRESS and has a deadline; its phase now (shared {@link DeadlineClassifier}); for an overdue
 *       deadline that it is not older than the first-enablement cutoff; the recipient is an active user, and for
 *       a group task is the assignee of the ACCEPTED, eligible assignment (membership and admission included);</li>
 *   <li>write one notification keyed by recipient, reminder type, task or assignment identity and deadline
 *       revision; a duplicate (another worker, a retry) is a no-op in the same statement.</li>
 * </ol>
 * A failure rolls back that candidate only. Exact-now ({@code deadline == now}) sends neither type: the next run sees
 * it overdue.
 */
@Service
public class DeadlineReminderService {

    static final String JOB_NAME = "deadline-reminders";

    private static final Logger log = LoggerFactory.getLogger(DeadlineReminderService.class);

    /** What one run did: reminders written, candidates that failed the recheck, candidates that threw. */
    public record RunResult(int sent, int skipped, int failed) {
    }

    private enum Outcome { SENT, SKIPPED }

    private final ReminderCandidateQuery candidates;
    private final TaskApi taskApi;
    private final AssignmentApi assignmentApi;
    private final UserApi userApi;
    private final NotificationApi notificationApi;
    private final ReminderJobStateRepository stateRepository;
    private final TransactionTemplate tx;
    private final ReminderProperties properties;
    private final Clock clock;

    @Autowired
    public DeadlineReminderService(ReminderCandidateQuery candidates, TaskApi taskApi, AssignmentApi assignmentApi,
                                   UserApi userApi, NotificationApi notificationApi,
                                   ReminderJobStateRepository stateRepository,
                                   PlatformTransactionManager transactionManager, ReminderProperties properties) {
        this(candidates, taskApi, assignmentApi, userApi, notificationApi, stateRepository, transactionManager,
                properties, Clock.systemUTC());
    }

    public DeadlineReminderService(ReminderCandidateQuery candidates, TaskApi taskApi, AssignmentApi assignmentApi,
                                   UserApi userApi, NotificationApi notificationApi,
                                   ReminderJobStateRepository stateRepository,
                                   PlatformTransactionManager transactionManager, ReminderProperties properties,
                                   Clock clock) {
        this.candidates = candidates;
        this.taskApi = taskApi;
        this.assignmentApi = assignmentApi;
        this.userApi = userApi;
        this.notificationApi = notificationApi;
        this.stateRepository = stateRepository;
        this.tx = new TransactionTemplate(transactionManager);
        this.properties = properties;
        this.clock = clock;
    }

    /** Runs once. Safe to run concurrently with itself (another worker or instance): duplicates are no-ops. */
    public RunResult runOnce() {
        Instant now = Instant.now(clock);
        Instant cutoff = firstEnablement(now);
        int sent = 0;
        int skipped = 0;
        int failed = 0;
        for (Phase phase : Phase.values()) {
            Instant lower = phase == Phase.UPCOMING ? now : cutoff;
            Instant upper = phase == Phase.UPCOMING ? now.plus(DeadlineClassifier.UPCOMING_WINDOW) : now;
            Instant afterDeadline = Instant.EPOCH;
            long afterTaskId = -1;
            for (int batch = 0; batch < properties.maxBatchesPerRun(); batch++) {
                List<Candidate> page = candidates.find(phase, lower, upper, afterDeadline, afterTaskId,
                        properties.batchSize());
                for (Candidate candidate : page) {
                    try {
                        if (process(candidate, cutoff) == Outcome.SENT) {
                            sent++;
                        } else {
                            skipped++;
                        }
                    } catch (RuntimeException e) {
                        failed++;
                        // Ids only: never the title or the content of a task.
                        log.warn("Deadline reminder failed for taskId={}: {}", candidate.taskId(),
                                e.getClass().getSimpleName());
                    }
                }
                if (page.size() < properties.batchSize()) {
                    break;
                }
                Candidate last = page.get(page.size() - 1);
                afterDeadline = last.deadline();
                afterTaskId = last.taskId();
            }
        }
        return new RunResult(sent, skipped, failed);
    }

    /** The persisted first-enablement instant; the first run (of any instance) writes it, later runs read it. */
    private Instant firstEnablement(Instant now) {
        return tx.execute(status -> {
            stateRepository.insertIfAbsent(JOB_NAME, now);
            return stateRepository.findById(JOB_NAME).orElseThrow().getEnabledAt();
        });
    }

    private Outcome process(Candidate candidate, Instant cutoff) {
        return tx.execute(status -> {
            Instant now = Instant.now(clock);
            boolean group = candidate.groupId() != null;

            // Locks, in order: group SHARE, assignment SHARE (group task), then the task row SHARE.
            Long recipientId;
            String referenceType;
            long referenceId;
            if (group) {
                Optional<AssignmentApi.ReminderRecipient> recipient =
                        assignmentApi.lockReminderRecipient(candidate.taskId());
                if (recipient.isEmpty()) {
                    return Outcome.SKIPPED;
                }
                recipientId = recipient.get().assigneeUserId();
                referenceType = ReminderEventKeys.GROUP_REFERENCE;
                referenceId = recipient.get().assignmentId();
            } else {
                recipientId = null;
                referenceType = ReminderEventKeys.PERSONAL_REFERENCE;
                referenceId = candidate.taskId();
            }
            Optional<TaskApi.DeadlineState> locked = taskApi.lockDeadlineState(candidate.taskId());
            if (locked.isEmpty()) {
                return Outcome.SKIPPED;
            }
            TaskApi.DeadlineState task = locked.get();
            if (group != (task.groupId() != null) || (group && !candidate.groupId().equals(task.groupId()))) {
                return Outcome.SKIPPED;
            }
            if (!group) {
                recipientId = task.ownerUserId();
            }
            if (task.deadline() == null
                    || (task.status() != TaskStatus.TODO && task.status() != TaskStatus.IN_PROGRESS)) {
                return Outcome.SKIPPED;
            }

            NotificationType type;
            String title;
            String content;
            switch (DeadlineClassifier.classify(task.deadline(), now)) {
                case UPCOMING -> {
                    type = NotificationType.DEADLINE_REMINDER;
                    title = "Công việc sắp đến hạn";
                    content = "Công việc \"" + task.title() + "\" sẽ đến hạn trong vòng 24 giờ tới.";
                }
                case OVERDUE -> {
                    if (task.deadline().isBefore(cutoff)) {
                        return Outcome.SKIPPED;
                    }
                    type = NotificationType.TASK_OVERDUE;
                    title = "Công việc đã quá hạn";
                    content = "Công việc \"" + task.title() + "\" đã quá hạn.";
                }
                default -> {
                    return Outcome.SKIPPED;
                }
            }
            boolean activeRecipient = userApi.findById(recipientId).map(UserSummary::active).orElse(false);
            if (!activeRecipient) {
                return Outcome.SKIPPED;
            }
            notificationApi.notifyEvent(recipientId, type, title, content, referenceType, referenceId,
                    ReminderEventKeys.key(type, referenceType, referenceId, task.deadlineRevision()));
            return Outcome.SENT;
        });
    }
}
