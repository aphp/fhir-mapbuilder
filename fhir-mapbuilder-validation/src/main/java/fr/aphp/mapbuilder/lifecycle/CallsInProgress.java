package fr.aphp.mapbuilder.lifecycle;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Counts the calls the server is answering, so that it does not stop in the middle of one (ADR 0013). Spring's graceful
 * shutdown is not enough: it gives up after 30 s, and a transformation may last longer.
 *
 * <p>Every endpoint answers in the thread of its request, the agent tools too: a call ends when the chain returns.
 */
@Component
public class CallsInProgress extends OncePerRequestFilter {

    private final AtomicInteger calls = new AtomicInteger();

    public boolean any() {
        return calls.get() > 0;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        calls.incrementAndGet();
        try {
            filterChain.doFilter(request, response);
        } finally {
            calls.decrementAndGet();
        }
    }
}
