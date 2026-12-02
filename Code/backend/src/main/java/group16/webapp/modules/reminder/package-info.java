/**
 * Deadline reminders (WP-6b): one background job that notifies the owner of a personal task, or the current
 * eligible assignee of a group task, once per reminder type and deadline revision.
 *
 * <p>ERD tables: {@code reminder_job_state} (V20); reads tasks, task_assignments, group_members, users and
 * notifications only to pick candidates (read-only SQL). Every write and every recheck goes through the public
 * APIs of the other modules, in the project lock order (group, assignment, task row).
 *
 * <p>Rules (see Code/backend/README.md, section 3):
 * <ul>
 *   <li>Other modules may only depend on the public interfaces in their {@code api} package.</li>
 *   <li>Never import another module's entity, repository or internal service.</li>
 * </ul>
 */
package group16.webapp.modules.reminder;
