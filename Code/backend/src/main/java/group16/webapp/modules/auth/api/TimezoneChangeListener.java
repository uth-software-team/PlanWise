package group16.webapp.modules.auth.api;

/**
 * Callback of the schedule module for a change of a user's timezone (WP-5) or planning window (SCH-PW). The auth module cannot depend on the
 * schedule module (which reads users through {@link UserApi}), so the profile update reaches it through this
 * interface. Both methods run in the profile update's transaction.
 */
public interface TimezoneChangeListener {

    /** Takes the owner's schedule lock; called before any column of the user's row is written. */
    void lockOwner(Long userId);

    /** The user's timezone changed: the CONFIRMED sessions that have not ended are validated again (HC-04). */
    void timezoneChanged(Long userId);

    /**
     * SCH-PW: the user's planning window changed, so the available time (availability rules ∩ planning window)
     * changed: the CONFIRMED sessions that have not ended are validated again (HC-02).
     */
    void planningWindowChanged(Long userId);
}
