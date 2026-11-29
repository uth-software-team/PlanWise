package group16.webapp.common.mail;

/** Sends one email synchronously; throws on failure. Use {@link MailDispatcher} from services. */
public interface EmailSender {

    void send(EmailMessage message) throws Exception;
}
