package fr.aphp.mapbuilder.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.lifecycle.CallsInProgress;
import fr.aphp.mapbuilder.lifecycle.ServerConsumers;
import fr.aphp.mapbuilder.lifecycle.StopWithoutConsumers;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.event.ContextClosedEvent;

/** Only a server launched by the extension stops for lack of consumers (ADR 0013). */
class LifecycleConfigTest {

    private final ApplicationContextRunner server = new ApplicationContextRunner()
            .withUserConfiguration(LifecycleConfig.class)
            .withBean(EngineHolder.class, () -> mock(EngineHolder.class))
            .withBean(CallsInProgress.class);

    @Test
    void aServerLaunchedByTheExtension_stopsWithoutConsumers() {
        server.withPropertyValues("mapbuilder.stop-without-consumers=true")
                .run(context -> assertThat(context).hasSingleBean(StopWithoutConsumers.class));
    }

    @Test
    void theServer_reallyStops_onceUnused() {
        // Each look at this clock is a minute later: the delay is over at the second check
        AtomicLong minutes = new AtomicLong();
        EngineHolder ready = mock(EngineHolder.class);
        when(ready.isReady()).thenReturn(true);
        new ApplicationContextRunner()
                .withUserConfiguration(LifecycleConfig.class)
                .withBean(EngineHolder.class, () -> ready)
                .withBean(CallsInProgress.class)
                .withBean(
                        "fastConsumers",
                        ServerConsumers.class,
                        () -> new ServerConsumers(() -> TimeUnit.MINUTES.toNanos(minutes.getAndIncrement())),
                        definition -> definition.setPrimary(true))
                .withPropertyValues("mapbuilder.stop-without-consumers=true")
                .run(context -> {
                    CountDownLatch closed = new CountDownLatch(1);
                    context.getSourceApplicationContext()
                            .addApplicationListener((ContextClosedEvent event) -> closed.countDown());
                    assertThat(closed.await(10, TimeUnit.SECONDS)).isTrue();
                });
    }

    @Test
    void aJarStartedByHand_doesNot_butTakesTheDeclarations() {
        server.run(context ->
                assertThat(context).hasSingleBean(ServerConsumers.class).doesNotHaveBean(StopWithoutConsumers.class));
    }
}
