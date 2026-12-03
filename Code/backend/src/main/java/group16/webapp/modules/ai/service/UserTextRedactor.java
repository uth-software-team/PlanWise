package group16.webapp.modules.ai.service;

import org.springframework.stereotype.Component;

import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Masks sensitive values a user may type before any conversation text is sent to the AI provider (assistant chat).
 * Pattern based and best effort: it does not recognise names, addresses or private facts written in words, so it is
 * not a complete protection; the page also asks users not to type such data.
 *
 * <p>Rules run in this order so overlapping matches resolve to the most specific one, and the replacement labels
 * contain no digit, {@code @} or long token, so a later rule never rewrites an earlier label:
 * <ol>
 *   <li>the caller's own e-mail (case-insensitive) and JWT-like, Google ({@code AIza…}) and {@code sk-…} keys;</li>
 *   <li>e-mail addresses;</li>
 *   <li>long secret-like tokens: 32+ chars of {@code [A-Za-z0-9_+/=-]} with at least one letter and one digit;</li>
 *   <li>Vietnamese phone numbers ({@code 0}/{@code +84}, mobile 10 digits or landline 11, optional single space or
 *       dot between digits);</li>
 *   <li>any run of 9+ digits (ID, card or account numbers).</li>
 * </ol>
 * Ordinary scheduling text is left alone: times (19:00, 19h30), dates (04/12, 2026-12-04, 04.12.2026), durations
 * (45 phút) and short numbers.
 */
@Component
public class UserTextRedactor {

    static final String EMAIL = "[email]";
    static final String PHONE = "[số điện thoại]";
    static final String NUMBER = "[số]";
    static final String SECRET = "[bí mật]";

    private record Rule(Pattern pattern, String label) {
    }

    private static final List<Rule> RULES = List.of(
            new Rule(Pattern.compile("\\beyJ[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}(?:\\.[A-Za-z0-9_-]+)?"), SECRET),
            new Rule(Pattern.compile("\\bAIza[0-9A-Za-z_-]{20,}"), SECRET),
            new Rule(Pattern.compile("\\bsk-[A-Za-z0-9_-]{16,}"), SECRET),
            new Rule(Pattern.compile("[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}"), EMAIL),
            new Rule(Pattern.compile("(?<![A-Za-z0-9_+/=-])(?=[A-Za-z0-9_+/=-]*[0-9])(?=[A-Za-z0-9_+/=-]*[A-Za-z])"
                    + "[A-Za-z0-9_+/=-]{32,}(?![A-Za-z0-9_+/=-])"), SECRET),
            new Rule(Pattern.compile("(?<![0-9A-Za-z+])(?:\\+84[ .]?|0)(?:[35789](?:[ .]?[0-9]){8}|2(?:[ .]?[0-9]){9})"
                    + "(?![0-9A-Za-z])"), PHONE),
            new Rule(Pattern.compile("(?<![0-9])[0-9]{9,}(?![0-9])"), NUMBER));

    /**
     * @param text        user or advice text (may be null)
     * @param callerEmail the authenticated caller's e-mail, masked even if it does not look like an address
     */
    public String redact(String text, String callerEmail) {
        if (text == null || text.isEmpty()) {
            return text;
        }
        String result = text;
        if (callerEmail != null && !callerEmail.isBlank()) {
            result = Pattern.compile(Pattern.quote(callerEmail.strip()), Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE)
                    .matcher(result).replaceAll(Matcher.quoteReplacement(EMAIL));
        }
        for (Rule rule : RULES) {
            result = rule.pattern().matcher(result).replaceAll(Matcher.quoteReplacement(rule.label()));
        }
        return result;
    }
}
