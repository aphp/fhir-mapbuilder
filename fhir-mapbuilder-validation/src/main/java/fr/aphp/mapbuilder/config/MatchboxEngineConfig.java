package fr.aphp.mapbuilder.config;

import fr.aphp.mapbuilder.engine.EngineFactory;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.packages.PackageSource;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.context.ApplicationListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.event.ContextRefreshedEvent;

@Configuration
public class MatchboxEngineConfig {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(MatchboxEngineConfig.class);

    @Bean
    public EngineFactory engineFactory() {
        return EngineFactory.r4();
    }

    /** The one owner of the engine: it builds every engine through the factory, the first one included. */
    @Bean
    public EngineHolder engineHolder(EngineFactory engineFactory, PackageSource packageSource) {
        log.info("Initializing MatchboxEngine...");
        return new EngineHolder(engineFactory, packageSource);
    }

    /** Loads the IGs given with -ig once the context is up; /health answers 503 until this load ends. */
    @Bean
    public ApplicationListener<ContextRefreshedEvent> startupLoad(
            EngineHolder engineHolder, ApplicationArguments args) {
        return event -> {
            log.info("Application context refreshed. Initializing packages...");
            engineHolder.loadAtStartup(args.getSourceArgs());
        };
    }

    @Bean
    public WebServerFactoryCustomizer<TomcatServletWebServerFactory> serverPortCustomizer() {
        return factory -> {
            String port = System.getProperty("server.port", "9031");
            factory.setPort(Integer.parseInt(port));
        };
    }
}
