package group16.webapp.modules.ai.service;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.ai.client.AiClient;
import group16.webapp.modules.ai.client.AssistantIntentJsonSchema;
import group16.webapp.modules.ai.dto.AssistantChatRequest;
import group16.webapp.modules.ai.dto.AssistantChatResponse;
import group16.webapp.modules.ai.dto.AssistantContext;
import group16.webapp.modules.ai.dto.AssistantLimits;
import group16.webapp.modules.ai.dto.AssistantMessage;
import group16.webapp.modules.ai.dto.AssistantMessageKind;
import group16.webapp.modules.ai.dto.AssistantRole;
import group16.webapp.modules.ai.dto.AssistantTopic;
import group16.webapp.modules.ai.service.AssistantDataService.DataAnswer;
import group16.webapp.modules.auth.api.UserApi;
import group16.webapp.modules.auth.api.UserSummary;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

/**
 * AI assistant phase 1 (TV1 2026-12-03): one chat turn, strictly read-only (it never writes a task, a schedule or
 * any other row except the {@code ai_request_logs} audit row). Order of one turn:
 * <ol>
 *   <li>the caller must be an existing, active account (else 401);</li>
 *   <li>shape and size checks (400 {@code INVALID_INPUT}, field {@code messages});</li>
 *   <li>every ADVICE message is verified against its signature for THIS caller, before any redaction (400);</li>
 *   <li>AI rate limits (429), so a rejected request never costs quota;</li>
 *   <li>redaction of every USER and ADVICE text, prompt, exactly one provider call and one audit row
 *       ({@code ASSISTANT_CHAT});</li>
 *   <li>the validated intent is answered: data questions by {@link AssistantDataService} with backend sentences
 *       (DATA), advice, clarifying questions and task drafts with the AI's text (signed ADVICE).</li>
 * </ol>
 * Time ("today", "tomorrow", "from now on") comes only from the injected {@link Clock} and the account time zone.
 * The chat is never stored; neither texts nor prompts are logged.
 */
@Service
public class AssistantService {

    private static final String INVALID_MESSAGES = "messages";
    private static final SecureRandom RANDOM = new SecureRandom();

    private final UserApi userApi;
    private final AiCallAuditor auditor;
    private final AssistantIntentValidator intentValidator;
    private final AssistantDataService dataService;
    private final AdviceSigner signer;
    private final UserTextRedactor redactor;
    private final AiRateLimits rateLimits;
    private final Clock clock;

    @Autowired
    public AssistantService(UserApi userApi, AiClient aiClient, AiRequestLogWriter logWriter,
                            AssistantIntentValidator intentValidator, AssistantDataService dataService,
                            AdviceSigner signer, UserTextRedactor redactor, AiRateLimits rateLimits) {
        this(userApi, aiClient, logWriter, intentValidator, dataService, signer, redactor, rateLimits,
                Clock.systemUTC());
    }

    public AssistantService(UserApi userApi, AiClient aiClient, AiRequestLogWriter logWriter,
                            AssistantIntentValidator intentValidator, AssistantDataService dataService,
                            AdviceSigner signer, UserTextRedactor redactor, AiRateLimits rateLimits, Clock clock) {
        this.userApi = userApi;
        this.auditor = new AiCallAuditor(aiClient, logWriter::recordAssistantChat);
        this.intentValidator = intentValidator;
        this.dataService = dataService;
        this.signer = signer;
        this.redactor = redactor;
        this.rateLimits = rateLimits;
        this.clock = clock;
    }

    public AssistantChatResponse chat(Long userId, AssistantChatRequest request) {
        UserSummary user = userApi.findById(userId)
                .filter(UserSummary::active)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
        Instant now = clock.instant();
        List<AssistantMessage> messages = request.messages();
        checkShape(messages);
        checkSignatures(userId, messages, now);
        rateLimits.check(userId);

        ZoneId zone = zoneOf(user.timezone());
        LocalDate today = now.atZone(zone).toLocalDate();
        AssistantContext previous = request.context() == null ? AssistantContext.empty() : request.context();

        List<AssistantPrompt.Entry> conversation = new ArrayList<>(messages.size());
        for (AssistantMessage message : messages) {
            conversation.add(toEntry(message, user.email()));
        }
        String latest = ((AssistantPrompt.UserEntry) conversation.getLast()).text();
        String prompt = new AssistantPrompt(now, zone, previous, conversation, nonce()).render();
        AssistantIntent intent = auditor.call(userId, AiCallAuditor.sha256Hex(latest), prompt,
                AssistantIntentJsonSchema.SCHEMA, json -> intentValidator.validate(json, today));

        return switch (intent.intent()) {
            case LIST_TODAY -> data(dataService.agenda(userId, intent.date() == null ? today : intent.date(), zone, now));
            case PRIORITIZE -> data(dataService.prioritize(userId, previous, zone, now));
            case FIND_FREE_TIME -> data(freeTime(userId, intent, previous, today, zone, now));
            case CREATE_TASK -> advice(userId, intent.reply() == null
                            ? "Mình đã soạn bản nháp công việc. Bạn xem lại, chỉnh sửa rồi bấm Lưu nhé." : intent.reply(),
                    previous.withTopic(AssistantTopic.TASK_DRAFT), intent, now);
            case ADVICE, CLARIFY -> advice(userId, intent.reply(), previous.withTopic(AssistantTopic.ADVICE), null, now);
        };
    }

    /**
     * A follow-up such as "Còn buổi sáng?" keeps the day and the length of the previous free-time question when the
     * AI leaves them out; the part of the day is used only when the AI says the user named one.
     */
    private DataAnswer freeTime(Long userId, AssistantIntent intent, AssistantContext previous, LocalDate today,
                                ZoneId zone, Instant now) {
        boolean followUp = previous.topic() == AssistantTopic.FREE_TIME;
        LocalDate date = intent.date() != null ? intent.date()
                : followUp && previous.date() != null ? previous.date() : today;
        Integer minutes = intent.durationMinutes() != null ? intent.durationMinutes()
                : followUp ? previous.durationMinutes() : null;
        return dataService.freeTime(userId, date, intent.partOfDay(), minutes, zone, now);
    }

    private static AssistantChatResponse data(DataAnswer answer) {
        return new AssistantChatResponse(answer.reply(), AssistantMessageKind.DATA, null, null, answer.ref(),
                answer.context(), null);
    }

    private AssistantChatResponse advice(Long userId, String reply, AssistantContext context, AssistantIntent intent,
                                         Instant now) {
        Instant issuedAt = AdviceSigner.issueTime(now);
        return new AssistantChatResponse(reply, AssistantMessageKind.ADVICE, issuedAt,
                signer.sign(userId, issuedAt, reply), null, context, intent == null ? null : intent.draft());
    }

    private AssistantPrompt.Entry toEntry(AssistantMessage message, String callerEmail) {
        if (message.role() == AssistantRole.USER) {
            return new AssistantPrompt.UserEntry(redactor.redact(message.text(), callerEmail));
        }
        if (message.kind() == AssistantMessageKind.ADVICE) {
            return new AssistantPrompt.AdviceEntry(redactor.redact(message.text(), callerEmail));
        }
        return new AssistantPrompt.DataEntry(message.data());
    }

    /** Roles, kinds and sizes. A DATA message never carries text; the latest message is a USER question. */
    private static void checkShape(List<AssistantMessage> messages) {
        if (messages.isEmpty() || messages.size() > AssistantLimits.MESSAGES_MAX) {
            throw invalid("at most " + AssistantLimits.MESSAGES_MAX + " messages");
        }
        int total = 0;
        for (AssistantMessage message : messages) {
            if (message.role() == AssistantRole.USER) {
                if (message.kind() != null || message.issuedAt() != null || message.signature() != null
                        || message.data() != null) {
                    throw invalid("a user message has text only");
                }
                total += requireText(message.text(), AssistantLimits.USER_TEXT_MAX);
            } else if (message.kind() == AssistantMessageKind.ADVICE) {
                if (message.data() != null || message.issuedAt() == null || message.signature() == null) {
                    throw invalid("an advice message needs issuedAt and signature");
                }
                total += requireText(message.text(), AssistantLimits.ADVICE_TEXT_MAX);
            } else if (message.kind() == AssistantMessageKind.DATA) {
                if (message.text() != null || message.issuedAt() != null || message.signature() != null
                        || message.data() == null || !message.data().topic().isData()) {
                    throw invalid("a data message has its data reference only");
                }
            } else {
                throw invalid("an assistant message needs a kind");
            }
        }
        if (total > AssistantLimits.TOTAL_TEXT_MAX) {
            throw invalid("the conversation is too long");
        }
        if (messages.getLast().role() != AssistantRole.USER) {
            throw invalid("the last message must be the user's question");
        }
    }

    private static int requireText(String text, int max) {
        if (text == null || text.isBlank()) {
            throw invalid("text must not be blank");
        }
        int length = text.codePointCount(0, text.length());
        if (length > max) {
            throw invalid("text is too long");
        }
        return length;
    }

    private void checkSignatures(Long userId, List<AssistantMessage> messages, Instant now) {
        for (AssistantMessage message : messages) {
            if (message.role() == AssistantRole.ASSISTANT && message.kind() == AssistantMessageKind.ADVICE
                    && !signer.verify(userId, message.issuedAt(), message.text(), message.signature(), now)) {
                throw invalid("an assistant answer was changed or has expired; start a new conversation");
            }
        }
    }

    private static AppException invalid(String reason) {
        return new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(),
                Map.of(INVALID_MESSAGES, reason));
    }

    private static ZoneId zoneOf(String timezone) {
        return ZoneId.of(DateUtils.isValidTimezone(timezone) ? timezone : DateUtils.DEFAULT_TIMEZONE);
    }

    private static String nonce() {
        byte[] bytes = new byte[16];
        RANDOM.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }
}
