package fr.aphp.mapbuilder.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

/** {@code /health} answers 503 until the engine holder's startup load ends, then 200. */
class HealthControllerTest {

    @Test
    void health_returns503_untilTheStartupLoadEnds_then200(@TempDir Path tmp) throws Exception {
        Path ig = Files.write(
                tmp.resolve("ig.tgz"),
                TestPackages.tgz(Map.of("package.json", TestPackages.manifest("my.ig", "0.1.0"))));
        CountDownLatch loadStarted = new CountDownLatch(1);
        CountDownLatch endLoad = new CountDownLatch(1);
        MatchboxEngine engine = mock(MatchboxEngine.class);
        doAnswer(invocation -> {
                    loadStarted.countDown();
                    endLoad.await();
                    return null;
                })
                .when(engine)
                .loadPackage(any());
        EngineHolder engineHolder = new EngineHolder(() -> engine, TestPackages.noSource());
        HealthController controller = new HealthController(engineHolder);

        assertStartingUp(controller.health());
        CompletableFuture<Void> startup =
                CompletableFuture.runAsync(() -> engineHolder.loadAtStartup(List.of(ig.toString())));
        loadStarted.await();
        assertStartingUp(controller.health());

        endLoad.countDown();
        startup.get(5, TimeUnit.SECONDS);
        ResponseEntity<String> response = controller.health();
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).contains("fully initialized");
    }

    private static void assertStartingUp(ResponseEntity<String> response) {
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(response.getBody()).contains("starting up");
    }
}
