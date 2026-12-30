package fr.aphp.mapbuilder.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.core.EngineSession;
import fr.aphp.mapbuilder.core.PackageId;
import fr.aphp.mapbuilder.core.model.PackageUnloadableError;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The engine holder with a fake engine factory whose engines can block a load on demand. */
class EngineHolderTest {

    @TempDir
    Path tmp;

    final ExecutorService threads = Executors.newCachedThreadPool();
    Path ig;

    @BeforeEach
    void writeAnIg() throws Exception {
        ig = Files.write(
                tmp.resolve("ig.tgz"),
                TestPackages.tgz(Map.of("package.json", TestPackages.manifest("my.ig", "0.1.0"))));
    }

    @AfterEach
    void stopThreads() {
        threads.shutdownNow();
    }

    @Test
    void aPackageLoadStartedDuringAnOperation_waitsForIt() throws Exception {
        EngineHolder holder = new EngineHolder(() -> mock(MatchboxEngine.class), TestPackages.noSource());
        CountDownLatch runStarted = new CountDownLatch(1);
        CountDownLatch endRun = new CountDownLatch(1);

        Future<?> run = threads.submit(() -> holder.withEngine(engine -> {
            runStarted.countDown();
            endRun.await();
            return null;
        }));
        runStarted.await();
        Future<?> load = threads.submit(() -> holder.loadPackage(ig.toString()));

        assertStillWaiting(load);
        endRun.countDown();
        run.get(5, TimeUnit.SECONDS);
        load.get(5, TimeUnit.SECONDS);
    }

    @Test
    void aPackageLoadStartedDuringAHold_waitsForItToBeClosed() throws Exception {
        EngineHolder holder = new EngineHolder(() -> mock(MatchboxEngine.class), TestPackages.noSource());
        CountDownLatch held = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);

        Future<?> sequence = threads.submit(() -> {
            try (EngineHolder.Hold hold = holder.hold()) {
                held.countDown();
                release.await();
            }
            return null;
        });
        held.await();
        Future<?> load = threads.submit(() -> holder.loadPackage(ig.toString()));

        assertStillWaiting(load);
        release.countDown();
        sequence.get(5, TimeUnit.SECONDS);
        load.get(5, TimeUnit.SECONDS);
    }

    @Test
    void whileASessionIsOpen_anotherSessionAndAPackageLoadWait() throws Exception {
        // Parsing registers the map, so it writes to the engine: two sessions never use it at once (ADR 0011)
        EngineHolder holder = new EngineHolder(() -> mock(MatchboxEngine.class), TestPackages.noSource());
        CountDownLatch opened = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);

        Future<?> first = threads.submit(() -> {
            try (EngineSession session = holder.open()) {
                opened.countDown();
                release.await();
            }
            return null;
        });
        opened.await();
        Future<?> second = threads.submit(() -> holder.open().close());
        Future<?> load = threads.submit(() -> holder.loadPackage(ig.toString()));

        assertStillWaiting(second);
        assertThat(load).isNotDone();
        release.countDown();
        first.get(5, TimeUnit.SECONDS);
        second.get(5, TimeUnit.SECONDS);
        load.get(5, TimeUnit.SECONDS);
    }

    @Test
    void aSessionOpenedDuringAPackageLoad_waitsForTheLoad() throws Exception {
        CountDownLatch loadStarted = new CountDownLatch(1);
        CountDownLatch endLoad = new CountDownLatch(1);
        EngineHolder holder = new EngineHolder(() -> blockingEngine(loadStarted, endLoad), TestPackages.noSource());

        Future<?> load = threads.submit(() -> holder.loadPackage(ig.toString()));
        loadStarted.await();
        Future<?> session = threads.submit(() -> holder.open().close());

        assertStillWaiting(session);
        endLoad.countDown();
        load.get(5, TimeUnit.SECONDS);
        session.get(5, TimeUnit.SECONDS);
    }

    @Test
    void aFailedPackageLoad_leavesThePreviousEngineAnswering() throws Exception {
        MatchboxEngine first = mock(MatchboxEngine.class);
        MatchboxEngine rejecting = mock(MatchboxEngine.class);
        doThrow(new RuntimeException("bad package")).when(rejecting).loadPackage(any());
        Iterator<MatchboxEngine> engines = List.of(first, rejecting).iterator();
        EngineHolder holder = new EngineHolder(engines::next, TestPackages.noSource());

        assertThatThrownBy(() -> holder.loadPackage(ig.toString())).isInstanceOf(PackageUnloadableError.class);

        MatchboxEngine answering = holder.withEngine(engine -> engine);
        assertThat(answering).isSameAs(first);
    }

    @Test
    void aPackageLoad_swapsInTheNewEngineOnceLoaded() throws Exception {
        MatchboxEngine first = mock(MatchboxEngine.class);
        MatchboxEngine second = mock(MatchboxEngine.class);
        Iterator<MatchboxEngine> engines = List.of(first, second).iterator();
        EngineHolder holder = new EngineHolder(engines::next, TestPackages.noSource());

        assertThat(holder.loadPackage(ig.toString()).loaded()).containsExactly(new PackageId("my.ig", "0.1.0"));

        MatchboxEngine answering = holder.withEngine(engine -> engine);
        assertThat(answering).isSameAs(second);
        verify(second).loadPackage(any());
        verify(first, never()).loadPackage(any());
    }

    @Test
    void theStartupLoad_loadsEachIgIntoTheCurrentEngine_thenMarksItReady() throws Exception {
        MatchboxEngine first = mock(MatchboxEngine.class);
        EngineHolder holder = new EngineHolder(() -> first, TestPackages.noSource());
        assertThat(holder.isReady()).isFalse();

        holder.loadAtStartup(List.of(ig.toString()));

        verify(first).loadPackage(any());
        assertThat(holder.isReady()).isTrue();
    }

    @Test
    void theStartupLoad_marksTheEngineReady_evenWhenAnIgCannotBeLoaded() {
        EngineHolder holder = new EngineHolder(() -> mock(MatchboxEngine.class), TestPackages.noSource());

        holder.loadAtStartup(List.of(tmp.resolve("missing.tgz").toString()));

        assertThat(holder.isReady()).isTrue();
    }

    @Test
    void theEngineIsNotReady_whileTheStartupLoadRuns() throws Exception {
        CountDownLatch loadStarted = new CountDownLatch(1);
        CountDownLatch endLoad = new CountDownLatch(1);
        EngineHolder holder = new EngineHolder(() -> blockingEngine(loadStarted, endLoad), TestPackages.noSource());

        Future<?> startup = threads.submit(() -> holder.loadAtStartup(List.of(ig.toString())));
        loadStarted.await();

        assertThat(holder.isReady()).isFalse();
        endLoad.countDown();
        startup.get(5, TimeUnit.SECONDS);
        assertThat(holder.isReady()).isTrue();
    }

    @Test
    void anOperationStartedDuringTheStartupLoad_waitsForEveryIg() throws Exception {
        Path otherIg = Files.write(
                tmp.resolve("other-ig.tgz"),
                TestPackages.tgz(Map.of("package.json", TestPackages.manifest("other.ig", "0.1.0"))));
        List<String> events = Collections.synchronizedList(new ArrayList<>());
        CountDownLatch firstIgStarted = new CountDownLatch(1);
        CountDownLatch endFirstIg = new CountDownLatch(1);
        MatchboxEngine engine = mock(MatchboxEngine.class);
        doAnswer(invocation -> {
                    if (events.isEmpty()) {
                        firstIgStarted.countDown();
                        endFirstIg.await();
                    }
                    events.add("ig");
                    return null;
                })
                .when(engine)
                .loadPackage(any());
        EngineHolder holder = new EngineHolder(() -> engine, TestPackages.noSource());

        Future<?> startup = threads.submit(() -> holder.loadAtStartup(List.of(ig.toString(), otherIg.toString())));
        firstIgStarted.await();
        Future<?> operation = threads.submit(() -> holder.withEngine(current -> events.add("operation")));
        assertStillWaiting(operation);
        endFirstIg.countDown();

        startup.get(5, TimeUnit.SECONDS);
        operation.get(5, TimeUnit.SECONDS);
        assertThat(events).containsExactly("ig", "ig", "operation");
    }

    // An engine whose package load signals that it started, then waits to be let through
    private static MatchboxEngine blockingEngine(CountDownLatch loadStarted, CountDownLatch endLoad) {
        MatchboxEngine engine = mock(MatchboxEngine.class);
        try {
            doAnswer(invocation -> {
                        loadStarted.countDown();
                        endLoad.await();
                        return null;
                    })
                    .when(engine)
                    .loadPackage(any());
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        return engine;
    }

    private static void assertStillWaiting(Future<?> operation) throws InterruptedException {
        Thread.sleep(300);
        assertThat(operation).isNotDone();
    }
}
