package group16.webapp.modules.ai.service;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** Redaction of user-typed sensitive values before any text reaches the AI provider. */
class UserTextRedactorTests {

	private final UserTextRedactor redactor = new UserTextRedactor();

	private String redact(String text) {
		return redactor.redact(text, "Caller@Example.com");
	}

	@Test
	void masksEmailsPhonesLongNumbersAndSecrets() {
		String out = redact("Mail ban@example.com, gọi 0912 345 678 hoặc +84 912.345.678, CCCD 079123456789, "
				+ "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123, key AIzaSyA1b2C3d4E5f6G7h8I9j0KlMnOpQr, "
				+ "sk-abcdefghijklmnop1234 và Zx9" + "k".repeat(40));
		assertThat(out).doesNotContain("ban@example.com", "0912", "345 678", "912.345.678", "079123456789",
				"eyJhbGci", "AIzaSy", "sk-abcdef", "Zx9kkk");
		assertThat(out).contains(UserTextRedactor.EMAIL, UserTextRedactor.PHONE, UserTextRedactor.NUMBER,
				UserTextRedactor.SECRET);
	}

	@Test
	void masksTheCallersOwnEmailCaseInsensitively() {
		assertThat(redact("liên hệ CALLER@EXAMPLE.COM nhé")).isEqualTo("liên hệ [email] nhé");
	}

	@Test
	void overlappingValuesResolveToOneLabel() {
		// A phone number inside an e-mail is masked as the e-mail, not split into e-mail + phone.
		assertThat(redact("0912345678@gmail.com")).isEqualTo("[email]");
		// Digits inside a JWT do not become a phone or number label.
		assertThat(redact("eyJ0912345678abc.eyJ0912345678def.sig0912345678")).isEqualTo("[bí mật]");
		// Labels are never rewritten by later rules.
		assertThat(redact("[email] [số điện thoại] [số] [bí mật]")).isEqualTo("[email] [số điện thoại] [số] [bí mật]");
	}

	@Test
	void ordinarySchedulingTextIsUntouched() {
		String text = "Tối mai 19:00–21:30, 19h30, ngày 04/12, 2026-12-04, 04.12.2026, 03-12-2026 10:00, "
				+ "thứ Sáu 45 phút, 2 tiếng, phòng 302, mã môn CS101, 20261204";
		assertThat(redact(text)).isEqualTo(text);
	}

	@Test
	void nullAndEmptyAreReturnedAsIs() {
		assertThat(redactor.redact(null, null)).isNull();
		assertThat(redactor.redact("", null)).isEmpty();
		assertThat(redactor.redact("abc", " ")).isEqualTo("abc");
	}
}
