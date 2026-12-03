package group16.webapp.modules.auth.service.impl;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OneTimeTokensTests {

	@Test
	void frontendBaseUrlAcceptsHttpUrlsAndStripsTheTrailingSlash() {
		assertThat(OneTimeTokens.frontendBaseUrl("http://localhost:5173")).isEqualTo("http://localhost:5173");
		assertThat(OneTimeTokens.frontendBaseUrl(" https://planwise.app/ ")).isEqualTo("https://planwise.app");
		assertThat(OneTimeTokens.frontendBaseUrl("https://example.com/planwise/"))
				.isEqualTo("https://example.com/planwise");
	}

	@Test
	void frontendBaseUrlRejectsValuesThatCannotMakeValidLinks() {
		for (String bad : new String[] {null, "", "planwise.app", "ftp://planwise.app", "http://my_host:5173",
				"https://user:pw@planwise.app", "https://planwise.app?x=1", "https://planwise.app#x", "http://",
				"https://plan wise.app"}) {
			assertThatThrownBy(() -> OneTimeTokens.frontendBaseUrl(bad)).as(String.valueOf(bad))
					.isInstanceOf(IllegalStateException.class).hasMessageContaining("app.frontend.base-url");
		}
	}
}
