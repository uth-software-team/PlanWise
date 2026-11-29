package group16.webapp.modules.auth.repository;

import group16.webapp.modules.auth.entity.EmailVerificationToken;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Optional;

/** Internal to the auth module. */
public interface EmailVerificationTokenRepository extends JpaRepository<EmailVerificationToken, Long> {

    /** SELECT ... FOR UPDATE, so two concurrent confirmations with the same link are serialized (single use). */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select t from EmailVerificationToken t where t.tokenHash = :tokenHash")
    Optional<EmailVerificationToken> findByTokenHashForUpdate(@Param("tokenHash") String tokenHash);

    /** Marks every unused token of the user as used, so only the newest link (or none) stays valid. */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("update EmailVerificationToken t set t.usedAt = :now where t.userId = :userId and t.usedAt is null")
    int invalidateUnusedTokens(@Param("userId") Long userId, @Param("now") Instant now);
}
