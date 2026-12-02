package group16.webapp.modules.ai.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.ai.dto.TaskDraftResponse;
import group16.webapp.modules.ai.dto.TaskParseRequest;
import group16.webapp.modules.ai.service.AiRateLimits;
import group16.webapp.modules.ai.service.AiTaskParseService;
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

    public AiController(AiTaskParseService parseService, AiRateLimits rateLimits) {
        this.parseService = parseService;
        this.rateLimits = rateLimits;
    }

    @PostMapping("/tasks/parse")
    public ApiResponse<TaskDraftResponse> parseTask(@Valid @RequestBody TaskParseRequest request) {
        Long userId = SecurityUtils.requireCurrentUserId();
        rateLimits.check(userId);
        return ApiResponse.ok(parseService.parse(userId, request.text()));
    }
}
