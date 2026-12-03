package group16.webapp.modules.availability.controller;

import group16.webapp.common.dto.ApiResponse;
import group16.webapp.common.util.SecurityUtils;
import group16.webapp.modules.availability.api.EditScope;
import group16.webapp.modules.availability.dto.FixedEventPreviewResponse;
import group16.webapp.modules.availability.dto.FixedEventRequest;
import group16.webapp.modules.availability.dto.FixedEventResponse;
import group16.webapp.modules.availability.service.FixedEventService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/v1/fixed-events")
public class FixedEventController {

    private final FixedEventService fixedEventService;

    public FixedEventController(FixedEventService fixedEventService) {
        this.fixedEventService = fixedEventService;
    }

    @GetMapping
    public ApiResponse<List<FixedEventResponse>> listFixedEvents() {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(fixedEventService.listFixedEvents(userId));
    }

    /** One personal event of the caller (404 for another user's event). */
    @GetMapping("/{id}")
    public ApiResponse<FixedEventResponse> getFixedEvent(@PathVariable Long id) {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(fixedEventService.getFixedEvent(userId, id));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<FixedEventResponse> createFixedEvent(@Valid @RequestBody FixedEventRequest request) {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(fixedEventService.createFixedEvent(userId, request));
    }

    /**
     * Previews the first occurrences a request would generate, without saving anything. With {@code fixedEventId} (and
     * the request's scope/occurrenceKey) it also reports how many single-occurrence changes the edit would drop.
     */
    @PostMapping("/preview")
    public ApiResponse<FixedEventPreviewResponse> preview(
            @Valid @RequestBody FixedEventRequest request,
            @RequestParam(required = false) Long fixedEventId,
            @RequestParam(required = false) Integer limit) {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(fixedEventService.preview(userId, request, fixedEventId, limit));
    }

    /**
     * Updates the event. {@code scope} (default ALL) and {@code occurrenceKey} in the body choose which occurrences
     * change; overlap with other items is returned as warnings and never blocks the save.
     */
    @PutMapping("/{id}")
    public ApiResponse<FixedEventResponse> updateFixedEvent(@PathVariable Long id,
                                                           @Valid @RequestBody FixedEventRequest request) {
        Long userId = SecurityUtils.requireCurrentUserId();
        return ApiResponse.ok(fixedEventService.updateFixedEvent(userId, id, request));
    }

    /**
     * Deletes the event, one occurrence ({@code scope=THIS_ONLY&occurrenceKey=...}), an occurrence and the later ones
     * ({@code THIS_AND_FOLLOWING}) or, by default, everything that has not started (past occurrences are kept).
     */
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteFixedEvent(@PathVariable Long id,
                                 @RequestParam(required = false) EditScope scope,
                                 @RequestParam(required = false) String occurrenceKey) {
        Long userId = SecurityUtils.requireCurrentUserId();
        fixedEventService.deleteFixedEvent(userId, id, scope, occurrenceKey);
    }
}
