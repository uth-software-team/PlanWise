package group16.webapp.modules.task.api;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/**
 * Validation of reference link URLs, shared by every module that stores one (task content WP-5, group events).
 * Moved from {@code task.service.TaskContentNormalizer} so other modules use only this {@code api} package
 * (audit AQ-01, TV1 2026-12-11); behaviour unchanged.
 */
public final class ReferenceUrls {

    /** Maximum URL length, counted in Unicode code points. */
    public static final int URL_MAX = 2048;

    private ReferenceUrls() {
    }

    /** null when the URL is an absolute http(s) URL with a host, no userinfo, within the length limit. */
    public static String urlProblem(String url) {
        if (url.isEmpty()) {
            return "must not be blank";
        }
        if (url.codePointCount(0, url.length()) > URL_MAX) {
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
}
