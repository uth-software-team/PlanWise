package group16.webapp.modules.auth.service.impl;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import group16.webapp.modules.auth.api.TimezoneChangeListener;
import group16.webapp.modules.auth.dto.ProfileUpdateRequest;
import group16.webapp.modules.auth.entity.User;
import group16.webapp.modules.auth.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.factory.ObjectProvider;

import java.time.LocalTime;
import java.util.Optional;

/**
 * SCH-PW: the scheduler uses availability ∩ planning window, so a profile update that changes the window re-checks
 * the owner's CONFIRMED sessions (after the owner lock), and one that keeps it does not. A timezone change already
 * re-checks them, so the window callback is not called a second time.
 */
@ExtendWith(MockitoExtension.class)
class ProfilePlanningWindowTests {

    private static final Long USER_ID = 7L;
    private static final String ZONE = "Asia/Ho_Chi_Minh";

    @Mock private UserRepository userRepository;
    @Mock private ObjectProvider<TimezoneChangeListener> listenerProvider;
    @Mock private TimezoneChangeListener listener;

    private ProfileServiceImpl service;

    @BeforeEach
    void setUp() {
        User user = new User("anna@example.com", "$2a$10$hash", "Anna", ZONE); // window 08:00-18:00 (default)
        when(userRepository.findById(USER_ID)).thenReturn(Optional.of(user));
        when(userRepository.saveAndFlush(any(User.class))).thenAnswer(call -> call.getArgument(0));
        when(listenerProvider.getIfAvailable()).thenReturn(listener);
        service = new ProfileServiceImpl(userRepository);
        service.setTimezoneListener(listenerProvider);
    }

    private void update(String zone, LocalTime start, LocalTime end) {
        service.update(USER_ID, new ProfileUpdateRequest("Anna", zone, start, end));
    }

    @Test
    void aNewWindowReChecksTheSessionsAfterTheOwnerLock() {
        update(ZONE, LocalTime.of(9, 0), LocalTime.of(18, 0));

        InOrder order = inOrder(listener, userRepository);
        order.verify(listener).lockOwner(USER_ID);
        order.verify(userRepository).saveAndFlush(any(User.class));
        order.verify(listener).planningWindowChanged(USER_ID);
        verify(listener, never()).timezoneChanged(any());
    }

    @Test
    void theSameWindowOrNoWindowReChecksNothing() {
        update(ZONE, LocalTime.of(8, 0), LocalTime.of(18, 0));
        update(ZONE, null, null);

        verify(listener, never()).planningWindowChanged(any());
        verify(listener, never()).timezoneChanged(any());
    }

    @Test
    void aTimezoneChangeReChecksOnceEvenWhenTheWindowChangesToo() {
        update("Asia/Bangkok", LocalTime.of(7, 30), LocalTime.of(21, 0));

        verify(listener).timezoneChanged(USER_ID);
        verify(listener, never()).planningWindowChanged(any());
    }
}
