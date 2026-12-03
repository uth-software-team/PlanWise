package group16.webapp.modules.task.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.modules.task.api.ReferenceLink;
import group16.webapp.modules.task.api.TaskCategory;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Normalization and validation of the Group Task content added by WP-5: description, ordered reference links and the
 * OTHER label. Limits are counted in Unicode code points. Every failure is collected per field and thrown once as
 * 400 {@code INVALID_INPUT} with {@code fieldErrors}; {@code prefix} is "" for the PUT body and "newTask." for the
 * create-and-assign body. Normalized values are what is compared for the no-op check and what is stored.
 */
public final class TaskContentNormalizer {

    public static final int DESCRIPTION_MAX = 5000;
    public static final int LINKS_MAX = 10;
    public static final int URL_MAX = 2048;
    public static final int LINK_LABEL_MAX = 120;
    public static final int OTHER_LABEL_MAX = 80;

    private final String prefix;
    private final Map<String, String> errors = new LinkedHashMap<>();

    public TaskContentNormalizer(String prefix) {
        this.prefix = prefix == null ? "" : prefix;
    }

    public void error(String field, String message) {
        errors.putIfAbsent(prefix + field, message);
    }

    /** Throws 400 INVALID_INPUT with every collected field error, if there is one. */
    public void throwIfInvalid() {
        if (!errors.isEmpty()) {
            throw new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(), new LinkedHashMap<>(errors));
        }
    }

    /** CRLF and CR become LF, both ends are trimmed, null becomes "". */
    public static String normalizeText(String text) {
        if (text == null) {
            return "";
        }
        return text.replace("\r\n", "\n").replace('\r', '\n').strip();
    }

    /** The description to store. The limit is enforced only when {@code enforceLimit} (new or changed text). */
    public String description(String raw, boolean enforceLimit) {
        String text = normalizeText(raw);
        if (enforceLimit && codePoints(text) > DESCRIPTION_MAX) {
            error("description", "must be at most " + DESCRIPTION_MAX + " characters");
        }
        return text;
    }

    /**
     * The label to store: null for a category other than OTHER (and for a blank label). {@code required} is true for
     * a new OTHER task and when switching to OTHER (also for an OTHER task that already has a label, which cannot
     * lose it); an existing unlabeled OTHER task is the legacy exception and may stay without one.
     */
    public String otherLabel(TaskCategory category, String raw, boolean required) {
        String label = raw == null ? null : raw.strip();
        if (label != null && label.isEmpty()) {
            label = null;
        }
        if (category != TaskCategory.OTHER) {
            if (label != null) {
                error("categoryOtherLabel", "is only allowed for the OTHER category");
            }
            return null;
        }
        if (label == null) {
            if (required) {
                error("categoryOtherLabel", "is required for the OTHER category");
            }
            return null;
        }
        if (codePoints(label) > OTHER_LABEL_MAX) {
            error("categoryOtherLabel", "must be at most " + OTHER_LABEL_MAX + " characters");
        }
        return label;
    }

    /** The ordered links to store: trimmed, blank labels dropped. Errors are keyed {@code referenceLinks[i].url|label}. */
    public List<ReferenceLink> links(List<ReferenceLink> raw) {
        List<ReferenceLink> result = new ArrayList<>();
        if (raw == null) {
            return result;
        }
        if (raw.size() > LINKS_MAX) {
            error("referenceLinks", "at most " + LINKS_MAX + " links");
        }
        for (int i = 0; i < raw.size(); i++) {
            ReferenceLink link = raw.get(i);
            if (link == null) {
                error("referenceLinks[" + i + "].url", "must not be null");
                continue;
            }
            String url = link.url() == null ? "" : link.url().strip();
            String label = link.label() == null ? null : link.label().strip();
            if (label != null && label.isEmpty()) {
                label = null;
            }
            String problem = urlProblem(url);
            if (problem != null) {
                error("referenceLinks[" + i + "].url", problem);
            }
            if (label != null && codePoints(label) > LINK_LABEL_MAX) {
                error("referenceLinks[" + i + "].label", "must be at most " + LINK_LABEL_MAX + " characters");
            }
            result.add(new ReferenceLink(url, label));
        }
        return result;
    }

    /** null when the URL is an absolute http(s) URL with a host, no userinfo, within the length limit. */
    public static String urlProblem(String url) {
        if (url.isEmpty()) {
            return "must not be blank";
        }
        if (codePoints(url) > URL_MAX) {
            return "must be at most " + URL_MAX + " characters";
        }
        boolean bad = url.codePoints().anyMatch(cp -> Character.isWhitespace(cp) || Character.isISOControl(cp));
        if (bad) {
            return "must not contain whitespace or control characters";
        }
        URI uri;
        try {
            uri = new URI(url);
        } catch (URISyntaxException e) {
            return "must be a valid absolute http or https URL";
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!uri.isAbsolute() || !(scheme.equals("http") || scheme.equals("https"))) {
            return "must be an absolute http or https URL";
        }
        // The authority is read by hand: java.net.URI does not see a non-ASCII (IDN) host as a host.
        String rest = url.substring(url.indexOf("://") + 3);
        int end = rest.length();
        for (char c : new char[] {'/', '?', '#'}) {
            int at = rest.indexOf(c);
            if (at >= 0 && at < end) {
                end = at;
            }
        }
        String authority = rest.substring(0, end);
        if (authority.indexOf('@') >= 0) {
            return "must not contain credentials";
        }
        String host = authority;
        if (host.startsWith("[")) {
            int close = host.indexOf(']');
            host = close < 0 ? "" : host.substring(0, close + 1);
        } else {
            int colon = host.lastIndexOf(':');
            if (colon >= 0) {
                String port = host.substring(colon + 1);
                if (!port.isEmpty() && !port.chars().allMatch(Character::isDigit)) {
                    return "must have a valid port";
                }
                host = host.substring(0, colon);
            }
        }
        if (host.isBlank()) {
            return "must have a host";
        }
        if (!host.startsWith("[")) {
            try {
                String ascii = java.net.IDN.toASCII(host);
                if (!ascii.matches("[A-Za-z0-9.-]+") || ascii.startsWith(".") || ascii.contains("..")) {
                    return "must have a valid host";
                }
            } catch (IllegalArgumentException e) {
                return "must have a valid host";
            }
        }
        return null;
    }

    public static int codePoints(String text) {
        return text == null ? 0 : text.codePointCount(0, text.length());
    }
}
