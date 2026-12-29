package fr.aphp.mapbuilder.config;

import fr.aphp.mapbuilder.engine.EngineFactory;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.engine.TransformLimits;
import fr.aphp.mapbuilder.packages.PackageSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class MatchboxEngineConfig {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(MatchboxEngineConfig.class);

    /** Every engine gets the limits the operator set (#378); an invalid one stops the startup. */
    @Bean
    public EngineFactory engineFactory(
            @Value("${" + TransformLimits.MAX_RULES + ":#{null}}") String maxRules,
            @Value("${" + TransformLimits.MAX_MILLIS + ":#{null}}") String maxMillis) {
        return EngineFactory.r4(TransformLimits.parse(maxRules, maxMillis));
    }

    /** The one owner of the engine: it builds every engine through the factory, the first one included. */
    @Bean
    public EngineHolder engineHolder(EngineFactory engineFactory, PackageSource packageSource) {
        log.info("Initializing MatchboxEngine...");
        return new EngineHolder(engineFactory, packageSource);
    }

    @Bean
    public WebServerFactoryCustomizer<TomcatServletWebServerFactory> serverPortCustomizer() {
        return factory -> {
            String port = System.getProperty("server.port", "9031");
            factory.setPort(Integer.parseInt(port));
        };
    }
}
