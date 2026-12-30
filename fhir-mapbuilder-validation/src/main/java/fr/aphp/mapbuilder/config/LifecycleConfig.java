package fr.aphp.mapbuilder.config;

import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.lifecycle.CallsInProgress;
import fr.aphp.mapbuilder.lifecycle.ServerConsumers;
import fr.aphp.mapbuilder.lifecycle.StopWithoutConsumers;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** When the server stops by itself (ADR 0013). */
@Configuration
@EnableScheduling
public class LifecycleConfig {

    /** Set by the extension when it launches the server. A jar started by hand never stops for lack of consumers. */
    static final String STOP_WITHOUT_CONSUMERS = "mapbuilder.stop-without-consumers";

    @Bean
    public ServerConsumers serverConsumers() {
        return new ServerConsumers(System::nanoTime);
    }

    // The context is closed in a thread of its own: closing it waits for the scheduled tasks to end
    @Bean
    @ConditionalOnProperty(name = STOP_WITHOUT_CONSUMERS, havingValue = "true")
    public StopWithoutConsumers stopWithoutConsumers(
            EngineHolder engineHolder,
            ServerConsumers consumers,
            CallsInProgress calls,
            ConfigurableApplicationContext context) {
        return new StopWithoutConsumers(
                engineHolder::isReady, consumers, calls::any, () -> new Thread(context::close, "stop").start());
    }
}
