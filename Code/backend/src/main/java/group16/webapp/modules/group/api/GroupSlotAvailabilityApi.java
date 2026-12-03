package group16.webapp.modules.group.api;

import java.time.Instant;
import java.util.Collection;
import java.util.Map;

/**
 * Public availability of group members for one exact slot (shared group events). Uses the same data and rules as the
 * common-time lookup: busy time (fixed events, committed sessions, accepted group events) and declared hours.
 */
public interface GroupSlotAvailabilityApi {

    /**
     * For every given user whether the whole half-open slot {@code [start, end)} is AVAILABLE (true) or UNCONFIRMED
     * (false). The caller has already checked that the users are members; no private reason is returned.
     */
    Map<Long, Boolean> availableMembers(Collection<Long> userIds, Instant start, Instant end);
}
