package fr.aphp.mapbuilder.lifecycle;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import org.junit.jupiter.api.Test;

/** When a server stops for lack of consumers (ADR 0013), checked every second of a clock that the test moves. */
class StopWithoutConsumersTest {

    private long now = -5_000_000_000L; // nanoTime may be negative
    private boolean ready = true;
    private boolean callInProgress = false;
    private int stops = 0;

    private final ServerConsumers consumers = new ServerConsumers(() -> now);
    private final StopWithoutConsumers server =
            new StopWithoutConsumers(() -> ready, consumers, () -> callInProgress, () -> stops++);

    private void pass(int seconds) {
        for (int i = 0; i < seconds; i++) {
            now += Duration.ofSeconds(1).toNanos();
            server.check();
        }
    }

    @Test
    void itStops_onceItHasHadNoConsumerFor30Seconds() {
        consumers.declare("window");
        pass(10);
        consumers.withdraw("window");
        pass(30);
        assertThat(stops).isZero();
        pass(1);
        assertThat(stops).isEqualTo(1);
    }

    @Test
    void itStops_onlyOnce() {
        pass(100);
        assertThat(stops).isEqualTo(1);
    }

    @Test
    void aWindowThatReloads_findsIt() {
        consumers.declare("before");
        pass(5);
        consumers.withdraw("before");
        pass(29);
        consumers.declare("after");
        pass(50);
        consumers.withdraw("after");
        pass(29);
        assertThat(stops).isZero();
    }

    @Test
    void itStaysForTheOtherWindow() {
        consumers.declare("one");
        consumers.declare("two");
        consumers.withdraw("one");
        for (int renewal = 0; renewal < 10; renewal++) {
            pass(20);
            consumers.declare("two");
        }
        assertThat(stops).isZero();
    }

    @Test
    void aDeclarationThatIsNotRenewed_expiresAfter60Seconds() {
        consumers.declare("crashed");
        pass(59 + 30);
        assertThat(stops).isZero();
        pass(1);
        assertThat(stops).isEqualTo(1);
    }

    @Test
    void theDelay_runsFromWhenItIsReady() {
        ready = false;
        pass(300);
        ready = true;
        pass(30);
        assertThat(stops).isZero();
        pass(1);
        assertThat(stops).isEqualTo(1);
    }

    @Test
    void aCallInProgress_endsFirst_butDoesNotKeepItAfterwards() {
        callInProgress = true;
        pass(100);
        assertThat(stops).isZero();
        callInProgress = false;
        pass(1);
        assertThat(stops).isEqualTo(1);
    }

    @Test
    void afterTheMachineHasSlept_theWindowsHaveTheTimeToRenew() {
        consumers.declare("window");
        now += Duration.ofHours(8).toNanos();
        pass(20);
        consumers.declare("window");
        pass(30);
        assertThat(stops).isZero();
    }

    @Test
    void theConsumers_areThoseDeclared_neitherWithdrawnNorExpired() {
        consumers.declare("crashed");
        pass(40);
        consumers.declare("open");
        consumers.declare("closed");
        consumers.withdraw("closed");
        assertThat(consumers.ids()).containsExactlyInAnyOrder("crashed", "open");
        now += Duration.ofSeconds(20).toNanos();
        assertThat(consumers.ids()).containsExactly("open");
    }

    @Test
    void anUnknownConsumer_mayWithdraw() {
        consumers.declare("known");
        consumers.withdraw("unknown");
        pass(50);
        assertThat(stops).isZero();
    }
}
