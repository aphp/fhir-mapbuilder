package fr.aphp.mapbuilder.lifecycle;

import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.LongSupplier;

/**
 * The server consumers (ADR 0013): the VS Code windows that have declared that they use the server. A declaration is
 * renewed by declaring again, and expires otherwise.
 */
public class ServerConsumers {

    static final Duration EXPIRY = Duration.ofSeconds(60);
    static final Duration DELAY_BEFORE_STOP = Duration.ofSeconds(30);

    private final LongSupplier nanoTime;
    private final Map<String, Long> declaredAt = new HashMap<>();

    // When no consumer was first seen, null while there is one
    private Long unusedSince;

    /** @param nanoTime a clock such as {@link System#nanoTime()} */
    public ServerConsumers(LongSupplier nanoTime) {
        this.nanoTime = nanoTime;
    }

    public synchronized void declare(String id) {
        declaredAt.put(id, nanoTime.getAsLong());
        unusedSince = null;
    }

    /** Does nothing when the consumer is not known, or no longer. */
    public synchronized void withdraw(String id) {
        declaredAt.remove(id);
    }

    /** The identifiers of the consumers, without the expired ones. */
    public synchronized List<String> ids() {
        forgetExpired(nanoTime.getAsLong());
        return List.copyOf(declaredAt.keySet());
    }

    /**
     * Forgets the expired declarations, then says whether there has been no consumer for the delay before the stop. To be
     * called regularly: the delay runs from the first call that finds none, not from an expiry. After the machine has slept, when every declaration has expired,
     * the windows so have the time to renew theirs.
     */
    public synchronized boolean checkUnusedForLong() {
        long now = nanoTime.getAsLong();
        forgetExpired(now);
        if (!declaredAt.isEmpty()) {
            unusedSince = null;
            return false;
        }
        if (unusedSince == null) {
            unusedSince = now;
        }
        return now - unusedSince >= DELAY_BEFORE_STOP.toNanos();
    }

    private void forgetExpired(long now) {
        declaredAt.values().removeIf(at -> now - at >= EXPIRY.toNanos());
    }
}
