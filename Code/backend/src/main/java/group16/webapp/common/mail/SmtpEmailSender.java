package group16.webapp.common.mail;

import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;

/**
 * Real SMTP delivery through Spring's {@link JavaMailSender} (spring.mail.*): Gmail SMTP with an App Password in
 * production, Mailpit locally, GreenMail in tests (TV1 2026-11-30). There is no logging or no-op sender.
 * Refuses to start when SMTP authentication is on but the username or password is missing.
 */
@Component
public class SmtpEmailSender implements EmailSender {

    private final JavaMailSender mailSender;
    private final InternetAddress from;

    public SmtpEmailSender(JavaMailSender mailSender,
                           @Value("${app.mail.from}") String fromAddress,
                           @Value("${app.mail.from-name}") String fromName,
                           @Value("${spring.mail.properties.mail.smtp.auth:false}") boolean smtpAuth,
                           @Value("${spring.mail.username:}") String username,
                           @Value("${spring.mail.password:}") String password) {
        if (smtpAuth && (username == null || username.isBlank() || password == null || password.isBlank())) {
            throw new IllegalStateException("MAIL_SMTP_AUTH is true but MAIL_USERNAME or MAIL_PASSWORD is not set. "
                    + "Define them in Code/backend/.env (Gmail: an App Password, never the account password).");
        }
        if (fromAddress == null || fromAddress.isBlank()) {
            throw new IllegalStateException("MAIL_FROM is not set.");
        }
        this.mailSender = mailSender;
        try {
            this.from = new InternetAddress(fromAddress.trim(), fromName, StandardCharsets.UTF_8.name());
            this.from.validate();
        } catch (Exception e) {
            throw new IllegalStateException("MAIL_FROM is not a valid email address.", e);
        }
    }

    @Override
    public void send(EmailMessage message) throws Exception {
        MimeMessage mime = mailSender.createMimeMessage();
        MimeMessageHelper helper = new MimeMessageHelper(mime, true, StandardCharsets.UTF_8.name());
        helper.setFrom(from);
        helper.setTo(message.to());
        helper.setSubject(message.subject());
        helper.setText(message.text(), message.html());
        mailSender.send(mime);
    }
}
