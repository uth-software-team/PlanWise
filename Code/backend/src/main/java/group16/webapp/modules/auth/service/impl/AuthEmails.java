package group16.webapp.modules.auth.service.impl;

import group16.webapp.common.mail.EmailMessage;
import group16.webapp.modules.auth.entity.User;
import org.springframework.web.util.HtmlUtils;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Account emails in Vietnamese (default) or English: plain text + HTML from the templates in {@code /mail/auth/}, no
 * images, no tracking. Links point at the frontend ({@code app.frontend.base-url}, checked at startup by
 * {@link OneTimeTokens#frontendBaseUrl}), never at the Host header of the request.
 */
final class AuthEmails {

    static final String KIND_VERIFY = "email-verification";
    static final String KIND_ALREADY_REGISTERED = "already-registered";
    static final String KIND_PASSWORD_RESET = "password-reset";

    private static final Locale VI = Locale.forLanguageTag("vi");

    private static final String ROOT = "/mail/auth/";

    private static final Pattern SLOT =
            Pattern.compile("\\{\\{([a-zA-Z][a-zA-Z0-9]*)}}");

    private static final String HTML = read("layout.html");
    private static final String TEXT = read("layout.txt");
    private static final String SECONDARY = read("secondary.html");
    private static final String EXPIRY = read("expiry.html");

    private static final Properties VI_MESSAGES = messages("vi");
    private static final Properties EN_MESSAGES = messages("en");

    private AuthEmails() {}

    // EMAIL VERIFICATION

    static EmailMessage verification(
            User user,
            String link,
            Duration ttl
    ) {
        return verification(user, link, ttl, VI);
    }

    static EmailMessage verification(
            User user,
            String link,
            Duration ttl,
            Locale locale
    ) {
        return create(
                user,
                KIND_VERIFY,
                "verify",
                link,
                null,
                ttl,
                locale
        );
    }

    // ALREADY REGISTERED

    static EmailMessage alreadyRegistered(
            User user,
            String loginLink,
            String forgotLink
    ) {
        return alreadyRegistered(user, loginLink, forgotLink, VI);
    }

    static EmailMessage alreadyRegistered(
            User user,
            String loginLink,
            String forgotLink,
            Locale locale
    ) {
        if (forgotLink == null) {
            throw new IllegalArgumentException(
                    "Missing password reset link"
            );
        }

        return create(
                user,
                KIND_ALREADY_REGISTERED,
                "registered",
                loginLink,
                forgotLink,
                null,
                locale
        );
    }

    // PASSWORD RESET

    static EmailMessage passwordReset(
            User user,
            String link,
            Duration ttl
    ) {
        return passwordReset(user, link, ttl, VI);
    }

    static EmailMessage passwordReset(
            User user,
            String link,
            Duration ttl,
            Locale locale
    ) {
        return create(
                user,
                KIND_PASSWORD_RESET,
                "reset",
                link,
                null,
                ttl,
                locale
        );
    }

    // EMAIL GENERATOR

    private static EmailMessage create(
            User user,
            String kind,
            String prefix,
            String link,
            String secondaryLink,
            Duration ttl,
            Locale locale
    ) {
        boolean en = isEnglish(locale);

        Properties p = en ? EN_MESSAGES : VI_MESSAGES;

        String primary = safeLink(link);

        String secondary = secondaryLink == null
                ? null
                : safeLink(secondaryLink);

        String name = user.getFullName();

        String greeting = msg(p, "greeting")
                .replace(
                        "{name}",
                        name == null || name.isBlank()
                                ? msg(p, "defaultName")
                                : name
                );

        if (!prefix.equals("registered") && ttl == null) {
            throw new IllegalArgumentException(
                    "Missing token lifetime"
            );
        }

        Map<String, String> values = new HashMap<>();

        values.put("lang", en ? "en" : "vi");
        values.put("title", msg(p, prefix + ".title"));
        values.put("intro", msg(p, prefix + ".intro"));
        values.put("greeting", greeting);
        values.put("body", msg(p, prefix + ".body"));
        values.put("action", msg(p, prefix + ".action"));
        values.put("link", primary);
        values.put("notice", msg(p, prefix + ".notice"));
        values.put("fallback", msg(p, "fallback"));
        values.put("footer", msg(p, "footer"));

        String expiry = ttl == null
                ? ""
                : msg(p, prefix + ".expiry")
                        .replace("{ttl}", describe(ttl, locale));

        String secondaryLabel = secondary == null
                ? ""
                : msg(p, "registered.secondary");

        // Plain text

        Map<String, String> textValues = new HashMap<>(values);

        textValues.put(
                "expiryBlock",
                expiry.isEmpty() ? "" : expiry + "\n\n"
        );

        textValues.put(
                "secondaryBlock",
                secondary == null
                        ? ""
                        : secondaryLabel + ": " + secondary + "\n\n"
        );

        // HTML escaping

        Map<String, String> htmlValues = new HashMap<>();

        values.forEach(
                (key, value) ->
                        htmlValues.put(key, HtmlUtils.htmlEscape(value))
        );

        htmlValues.put(
                "expiryBlock",
                expiry.isEmpty()
                        ? ""
                        : render(
                                EXPIRY,
                                Map.of(
                                        "expiryTitle",
                                        HtmlUtils.htmlEscape(
                                                msg(p, "expiryTitle")
                                        ),
                                        "expiry",
                                        HtmlUtils.htmlEscape(expiry)
                                )
                        )
        );

        htmlValues.put(
                "secondaryBlock",
                secondary == null
                        ? ""
                        : render(
                                SECONDARY,
                                Map.of(
                                        "secondaryLabel",
                                        HtmlUtils.htmlEscape(secondaryLabel),
                                        "secondaryLink",
                                        HtmlUtils.htmlEscape(secondary)
                                )
                        )
        );

        return new EmailMessage(
                kind,
                user.getId(),
                user.getEmail(),
                msg(p, prefix + ".subject"),
                render(TEXT, textValues),
                render(HTML, htmlValues)
        );
    }

    // DURATION FORMATTER

    static String describe(Duration ttl) {
        return describe(ttl, VI);
    }

    static String describe(Duration ttl, Locale locale) {

        if (ttl == null || ttl.isZero() || ttl.isNegative()) {
            throw new IllegalArgumentException(
                    "Token lifetime must be positive"
            );
        }

        long seconds = ttl.getSeconds();

        if (seconds == 0) {
            return isEnglish(locale)
                    ? "less than 1 second"
                    : "dưới 1 giây";
        }

        String unit = "second";
        long amount = seconds;

        if (ttl.getNano() == 0 && seconds % 86400 == 0) {
            unit = "day";
            amount = seconds / 86400;
        } else if (ttl.getNano() == 0 && seconds % 3600 == 0) {
            unit = "hour";
            amount = seconds / 3600;
        } else if (ttl.getNano() == 0 && seconds % 60 == 0) {
            unit = "minute";
            amount = seconds / 60;
        }

        Properties p = isEnglish(locale)
                ? EN_MESSAGES
                : VI_MESSAGES;

        return amount + " " + msg(
                p,
                unit + (amount == 1 ? ".one" : ".many")
        );
    }

    // SECURITY

    private static boolean isEnglish(Locale locale) {
        return locale != null && "en".equals(locale.getLanguage());
    }

    /**
     * The link must be http(s) with a host and no user info. Only the part before {@code ?}/{@code #} is parsed: the
     * token part is HTML-escaped where it is used, so it need not be a strict RFC 3986 URI.
     */
    private static String safeLink(String link) {
        if (link != null) {
            int cut = link.length();
            for (char c : new char[] {'?', '#'}) {
                int at = link.indexOf(c);
                if (at >= 0 && at < cut) {
                    cut = at;
                }
            }
            try {
                URI uri = new URI(link.substring(0, cut));
                boolean validScheme = "https".equalsIgnoreCase(uri.getScheme())
                        || "http".equalsIgnoreCase(uri.getScheme());
                if (validScheme && uri.getHost() != null && uri.getRawUserInfo() == null) {
                    return link;
                }
            } catch (URISyntaxException ignored) {
                // Never include sensitive tokens in exception messages.
            }
        }
        throw new IllegalArgumentException("Invalid account email URL");
    }

    // TEMPLATE ENGINE

    private static String render(
            String template,
            Map<String, String> values
    ) {
        Matcher matcher = SLOT.matcher(template);

        StringBuilder result = new StringBuilder();

        while (matcher.find()) {

            String value = values.get(matcher.group(1));

            if (value == null) {
                throw new IllegalStateException(
                        "Unknown email template slot: "
                                + matcher.group(1)
                );
            }

            matcher.appendReplacement(
                    result,
                    Matcher.quoteReplacement(value)
            );
        }

        return matcher.appendTail(result).toString();
    }

    private static String msg(Properties p, String key) {

        String value = p.getProperty(key);

        if (value == null) {
            throw new IllegalStateException(
                    "Missing email message: " + key
            );
        }

        return value;
    }

    // RESOURCE LOADER

    private static InputStream resource(String name) {

        InputStream input =
                AuthEmails.class.getResourceAsStream(ROOT + name);

        if (input == null) {
            throw new IllegalStateException(
                    "Missing email resource: " + name
            );
        }

        return input;
    }

    private static String read(String name) {

        try (InputStream input = resource(name)) {

            return new String(
                    input.readAllBytes(),
                    StandardCharsets.UTF_8
            );

        } catch (IOException e) {

            throw new IllegalStateException(
                    "Unable to load email template: " + name,
                    e
            );
        }
    }

    private static Properties messages(String lang) {

        Properties p = new Properties();

        try (
                InputStream input =
                        resource("messages_" + lang + ".properties");

                InputStreamReader reader =
                        new InputStreamReader(
                                input,
                                StandardCharsets.UTF_8
                        )
        ) {
            p.load(reader);
            return p;

        } catch (IOException e) {

            throw new IllegalStateException(
                    "Unable to load email translations",
                    e
            );
        }
    }
}
