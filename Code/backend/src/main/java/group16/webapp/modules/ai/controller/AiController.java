package group16.webapp.modules.ai.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.ai.dto.AssistantChatRequest;
import group16.webapp.modules.ai.dto.AssistantChatResponse;
import group16.webapp.modules.ai.dto.TaskDraftResponse;
import group16.webapp.modules.ai.dto.TaskParseRequest;
import group16.webapp.modules.ai.service.AiRateLimits;
import group16.webapp.modules.ai.service.AiTaskParseService;
import group16.webapp.modules.ai.service.AssistantService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * UC-02 AI task parsing. Returns a draft only (no task is saved; the user saves through POST /v1/tasks).
 * Gemini not configured, provider failures and invalid provider output are 503 AI_UNAVAILABLE; a missing or
 * inactive account is 401 UNAUTHENTICATED. Over the AI rate limits ({@link AiRateLimits}) the request is 429
 * TOO_MANY_REQUESTS before any provider call; invalid input (400) is rejected first and does not count.
 */
@RestController
@RequestMapping("/v1/ai")
public class AiController {

    private final AiTaskParseService parseService;
    private final AiRateLimits rateLimits;
    private final AssistantService assistantService;

    public AiController(AiTaskParseService parseService, AiRateLimits rateLimits, AssistantService assistantService) {
        this.parseService = parseService;
        this.rateLimits = rateLimits;
        this.assistantService = assistantService;
    }

    @PostMapping("/tasks/parse")
    public ApiResponse<TaskDraftResponse> parseTask(@Valid @RequestBody TaskParseRequest request) {
        Long userId = SecurityUtils.requireCurrentUserId();
        rateLimits.check(userId);
        return ApiResponse.ok(parseService.parse(userId, request.text()));
    }

    /**
     * AI assistant phase 1: one chat turn, read-only. 400 INVALID_INPUT (shape, size, or a changed/expired ADVICE
     * answer, field {@code messages}) is checked before the rate limits and costs no quota; 429 TOO_MANY_REQUESTS;
     * 503 AI_UNAVAILABLE when Gemini fails or answers invalid data. Nothing is saved except one audit row.
     */
    @io.swagger.v3.oas.annotations.responses.ApiResponses({
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "200", description = "OK"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "400",
                    description = "INVALID_INPUT: shape, size, or a changed or expired ADVICE answer"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "401", description = "UNAUTHENTICATED"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "429",
                    description = "TOO_MANY_REQUESTS: AI rate limits"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "503",
                    description = "AI_UNAVAILABLE: Gemini failed, timed out or answered invalid data")
    })
    @PostMapping("/assistant/chat")
    public ApiResponse<AssistantChatResponse> assistantChat(@Valid @RequestBody AssistantChatRequest request) {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(assistantService.chat(userId, request));
    }
}
