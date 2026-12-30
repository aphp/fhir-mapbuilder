package fr.aphp.mapbuilder.lifecycle;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import jakarta.servlet.ServletException;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class CallsInProgressTest {

    private final CallsInProgress calls = new CallsInProgress();

    @Test
    void aCall_isInProgressUntilItIsAnswered() throws Exception {
        assertThat(calls.any()).isFalse();
        calls.doFilter(
                new MockHttpServletRequest(),
                new MockHttpServletResponse(),
                (request, response) -> assertThat(calls.any()).isTrue());
        assertThat(calls.any()).isFalse();
    }

    @Test
    void aCallThatFails_isNoLongerInProgress() {
        assertThatThrownBy(() -> calls.doFilter(
                        new MockHttpServletRequest(), new MockHttpServletResponse(), (request, response) -> {
                            throw new ServletException("boom");
                        }))
                .hasMessage("boom");
        assertThat(calls.any()).isFalse();
    }
}
