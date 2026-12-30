package fr.aphp.mapbuilder.config;

import fr.aphp.mapbuilder.core.Engine;
import fr.aphp.mapbuilder.core.FhirPathEvaluations;
import fr.aphp.mapbuilder.core.ValidationRuns;
import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Builds the objects of the core, which knows nothing of Spring (ADR 0012). REST and the agent tools share them. */
@Configuration
public class CoreConfig {

    @Bean
    public ValidationRuns validationRuns(Engine engine) {
        return new ValidationRuns(engine, Clock.systemDefaultZone());
    }

    @Bean
    public FhirPathEvaluations fhirPathEvaluations(Engine engine) {
        return new FhirPathEvaluations(engine);
    }
}
