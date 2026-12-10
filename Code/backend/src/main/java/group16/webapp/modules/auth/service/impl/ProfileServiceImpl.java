package group16.webapp.modules.auth.service.impl;

import group16.webapp.common.exception.AppException;
import group16.webapp.common.exception.ErrorCode;
import group16.webapp.common.util.DateUtils;
import group16.webapp.modules.auth.api.TimezoneChangeListener;
import group16.webapp.modules.auth.dto.ProfileUpdateRequest;
import group16.webapp.modules.auth.dto.UserResponse;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.mapper.UserMapper;
import group16.webapp.modules.auth.repository.UserRepository;
import group16.webapp.modules.auth.service.ProfileService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalTime;
import java.util.Map;

@Service
public class ProfileServiceImpl implements ProfileService {

    private final UserRepository userRepository;

    /** Schedule module callback (WP-5); absent in unit tests that build the service by hand. */
    private ObjectProvider<TimezoneChangeListener> timezoneListener;

    public ProfileServiceImpl(UserRepository userRepository) {
        this.userRepository = userRepository;
    }

    @Autowired(required = false)
    public void setTimezoneListener(ObjectProvider<TimezoneChangeListener> timezoneListener) {
        this.timezoneListener = timezoneListener;
    }

    @Override
    @Transactional(readOnly = true)
    public UserResponse getCurrent(Long userId) {
        return UserMapper.toResponse(requireActiveUser(userId));
    }

    @Override
    @Transactional
    public UserResponse update(Long userId, ProfileUpdateRequest request) {
        String timezone = request.timezone().trim();
        if (!DateUtils.isValidTimezone(timezone)) {
            throw invalidField("timezone", "must be a valid IANA timezone, e.g. Asia/Ho_Chi_Minh");
        }
        boolean hasStart = request.planningStart() != null;
        boolean hasEnd = request.planningEnd() != null;
        if (hasStart != hasEnd) {
            throw invalidField(hasStart ? "planningEnd" : "planningStart",
                    "planningStart and planningEnd must be sent together");
        }
        if (hasStart && !request.planningStart().isBefore(request.planningEnd())) {
            throw new AppException(ErrorCode.INVALID_TIME_RANGE, "planningStart must be before planningEnd",
                    Map.of("planningEnd", "must be after planningStart"));
        }

        // WP-5: the owner's schedule lock first (lock order), before any column of the users row is written, so a
        // Confirm of this owner and the timezone change are serialized.
        TimezoneChangeListener listener = timezoneListener == null ? null : timezoneListener.getIfAvailable();
        if (listener != null) {
            listener.lockOwner(userId);
        }
        User user = requireActiveUser(userId);
        String previousTimezone = user.getTimezone();
        LocalTime previousStart = user.getPlanningStart();
        LocalTime previousEnd = user.getPlanningEnd();
        user.updateProfile(request.fullName().trim(), timezone);
        if (hasStart) {
            user.updatePlanningWindow(request.planningStart(), request.planningEnd());
        }
        User saved = userRepository.saveAndFlush(user);
        if (listener != null && !java.util.Objects.equals(previousTimezone, saved.getTimezone())) {
            listener.timezoneChanged(userId);
        } else if (listener != null && (!java.util.Objects.equals(previousStart, saved.getPlanningStart())
                || !java.util.Objects.equals(previousEnd, saved.getPlanningEnd()))) {
            // SCH-PW: available time = availability ∩ planning window, so a new window re-checks the sessions. A
            // timezone change above already re-checks them against the new window (the row is flushed first).
            listener.planningWindowChanged(userId);
        }
        return UserMapper.toResponse(saved);
    }

    /** A token stays valid for 24h, so a deleted or deactivated account must be rejected here. */
    private User requireActiveUser(Long userId) {
        return userRepository.findById(userId)
                .filter(User::isActive)
                .orElseThrow(() -> new AppException(ErrorCode.UNAUTHENTICATED));
    }

    private static AppException invalidField(String field, String message) {
        return new AppException(ErrorCode.INVALID_INPUT, ErrorCode.INVALID_INPUT.getMessage(), Map.of(field, message));
    }
}
