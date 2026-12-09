package group16.webapp.modules.schedule.service;

import group16.webapp.modules.schedule.repository.ScheduleOwnerLockRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.Objects;
import java.util.TreeSet;

/**
 * The owner schedule lock (WP-5). Lock order: group, assignment rows, <b>owner locks (user id ascending)</b>, the
 * owner's proposal, task row, session rows. Every writer of an owner's scheduling inputs (Fixed Event, availability,
 * timezone, the deadline or estimate of a task) and Confirm takes it first, so a Confirm and such a write of one
 * owner are serialized even when the owner has no draft to lock. Generate takes it first too, before the owner's
 * draft (task hierarchy F1, PR-T05): never take the draft and then this lock.
 *
 * <p>First use: the row is created with {@code INSERT ... ON CONFLICT DO NOTHING} in the caller's transaction and
 * then locked with {@code SELECT ... FOR UPDATE}. The insert waits only for another first use of the same owner
 * (its commit or rollback). That cannot form a cycle: every caller takes this lock after the group and assignment
 * locks and before any later-ranked lock, so the transaction that holds the row never waits for a lock the waiter
 * holds. The caller must take this lock before it writes any column of the owner's {@code users} row.
 */
@Component
public class ScheduleOwnerLockService {

    private final ScheduleOwnerLockRepository repository;

    public ScheduleOwnerLockService(ScheduleOwnerLockRepository repository) {
        this.repository = repository;
    }

    /** Locks the given owners in ascending id order (duplicates and nulls ignored). */
    @Transactional(propagation = Propagation.MANDATORY)
    public void lock(Collection<Long> ownerUserIds) {
        if (ownerUserIds == null) {
            return;
        }
        TreeSet<Long> ordered = new TreeSet<>();
        for (Long id : ownerUserIds) {
            if (Objects.nonNull(id)) {
                ordered.add(id);
            }
        }
        for (Long ownerId : ordered) {
            repository.insertIfAbsent(ownerId);
            repository.findForUpdate(ownerId);
        }
    }
}
