package fr.aphp.mapbuilder.lifecycle;

import java.util.function.BooleanSupplier;
import org.springframework.scheduling.annotation.Scheduled;

/** Stops the server once it has had no consumer for a while (ADR 0013). */
public class StopWithoutConsumers {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(StopWithoutConsumers.class);

    private final BooleanSupplier ready;
    private final ServerConsumers consumers;
    private final BooleanSupplier callInProgress;
    private final Runnable stop;
    private boolean stopped;

    /**
     * @param ready whether the startup load has ended: a window declares itself once it has
     * @param stop stops the server; called once
     */
    public StopWithoutConsumers(
            BooleanSupplier ready, ServerConsumers consumers, BooleanSupplier callInProgress, Runnable stop) {
        this.ready = ready;
        this.consumers = consumers;
        this.callInProgress = callInProgress;
        this.stop = stop;
    }

    @Scheduled(fixedDelay = 1000)
    public void check() {
        // In this order: the delay without consumers only starts to run once the server is ready
        if (!stopped && ready.getAsBoolean() && consumers.checkUnusedForLong() && !callInProgress.getAsBoolean()) {
            stopped = true;
            log.info("No VS Code window uses the server any more: it stops.");
            stop.run();
        }
    }
}
