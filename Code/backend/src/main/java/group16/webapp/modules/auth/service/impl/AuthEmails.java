package group16.webapp.modules.auth.service.impl;

import group16.webapp.common.mail.EmailMessage;
import group16.webapp.modules.auth.entity.User;
import org.springframework.web.util.HtmlUtils;

import java.time.Duration;

/**
 * Vietnamese account emails (plain text + HTML, no images, no tracking). Links point at the frontend
 * ({@code app.frontend.base-url}), never at the Host header of the request.
 */
final class AuthEmails {

    static final String KIND_VERIFY = "email-verification";
    static final String KIND_ALREADY_REGISTERED = "already-registered";
    static final String KIND_PASSWORD_RESET = "password-reset";

    private AuthEmails() {}

    static EmailMessage verification(User user, String link, Duration ttl) {
        String name = user.getFullName();
        String text = """
                Xin chào %s,

                Cảm ơn bạn đã đăng ký PlanWise. Mở liên kết dưới đây rồi bấm "Xác nhận email" để kích hoạt tài khoản:
                %s

                Liên kết có hiệu lực trong %s và chỉ dùng được một lần.
                Nếu bạn không đăng ký PlanWise, hãy bỏ qua email này.
                """.formatted(name, link, describe(ttl));
        String html = page(name,
                "<p>Cảm ơn bạn đã đăng ký PlanWise. Bấm nút dưới đây, rồi bấm <strong>Xác nhận email</strong> "
                        + "để kích hoạt tài khoản.</p>"
                        + button(link, "Xác nhận email")
                        + "<p>Liên kết có hiệu lực trong " + describe(ttl) + " và chỉ dùng được một lần.</p>"
                        + "<p>Nếu bạn không đăng ký PlanWise, hãy bỏ qua email này.</p>",
                link);
        return new EmailMessage(KIND_VERIFY, user.getId(), user.getEmail(),
                "Xác nhận email tài khoản PlanWise", text, html);
    }

    static EmailMessage alreadyRegistered(User user, String loginLink, String forgotLink) {
        String name = user.getFullName();
        String text = """
                Xin chào %s,

                Có người vừa dùng email này để đăng ký PlanWise, nhưng email đã có tài khoản.
                Đăng nhập: %s
                Quên mật khẩu: %s

                Nếu không phải bạn, hãy bỏ qua email này. Tài khoản của bạn không thay đổi.
                """.formatted(name, loginLink, forgotLink);
        String html = page(name,
                "<p>Có người vừa dùng email này để đăng ký PlanWise, nhưng email đã có tài khoản.</p>"
                        + button(loginLink, "Đăng nhập")
                        + "<p>Quên mật khẩu? <a href=\"" + attr(forgotLink) + "\">Đặt lại mật khẩu</a>.</p>"
                        + "<p>Nếu không phải bạn, hãy bỏ qua email này. Tài khoản của bạn không thay đổi.</p>",
                null);
        return new EmailMessage(KIND_ALREADY_REGISTERED, user.getId(), user.getEmail(),
                "Bạn đã có tài khoản PlanWise", text, html);
    }

    static EmailMessage passwordReset(User user, String link, Duration ttl) {
        String name = user.getFullName();
        String text = """
                Xin chào %s,

                Chúng tôi nhận được yêu cầu đặt lại mật khẩu PlanWise của bạn. Mở liên kết dưới đây để chọn mật khẩu mới:
                %s

                Liên kết có hiệu lực trong %s và chỉ dùng được một lần. Sau khi đặt lại, mọi phiên đăng nhập cũ sẽ bị đăng xuất.
                Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn không thay đổi.
                """.formatted(name, link, describe(ttl));
        String html = page(name,
                "<p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu PlanWise của bạn.</p>"
                        + button(link, "Đặt lại mật khẩu")
                        + "<p>Liên kết có hiệu lực trong " + describe(ttl) + " và chỉ dùng được một lần. "
                        + "Sau khi đặt lại, mọi phiên đăng nhập cũ sẽ bị đăng xuất.</p>"
                        + "<p>Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn không thay đổi.</p>",
                link);
        return new EmailMessage(KIND_PASSWORD_RESET, user.getId(), user.getEmail(),
                "Đặt lại mật khẩu PlanWise", text, html);
    }

    /** "30 phút", "24 giờ", "2 ngày". */
    static String describe(Duration ttl) {
        long minutes = ttl.toMinutes();
        if (minutes % (24 * 60) == 0) {
            return (minutes / (24 * 60)) + " ngày";
        }
        if (minutes % 60 == 0) {
            return (minutes / 60) + " giờ";
        }
        return minutes + " phút";
    }

    private static String page(String fullName, String body, String fallbackLink) {
        String fallback = fallbackLink == null ? ""
                : "<p style=\"color:#555;font-size:13px\">Nếu nút không hoạt động, hãy sao chép liên kết này: <br>"
                        + HtmlUtils.htmlEscape(fallbackLink) + "</p>";
        return "<!doctype html><html lang=\"vi\"><body style=\"font-family:Arial,sans-serif;color:#1f2937;"
                + "line-height:1.5\"><p>Xin chào " + HtmlUtils.htmlEscape(fullName) + ",</p>" + body + fallback
                + "<p style=\"color:#555;font-size:13px\">PlanWise</p></body></html>";
    }

    private static String button(String href, String label) {
        return "<p><a href=\"" + attr(href) + "\" style=\"display:inline-block;padding:10px 18px;"
                + "background:#4f46e5;color:#ffffff;border-radius:6px;text-decoration:none\">"
                + HtmlUtils.htmlEscape(label) + "</a></p>";
    }

    private static String attr(String value) {
        return HtmlUtils.htmlEscape(value);
    }
}
