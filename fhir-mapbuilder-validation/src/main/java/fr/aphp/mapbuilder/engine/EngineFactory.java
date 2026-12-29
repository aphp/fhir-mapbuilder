package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;

/** Builds an empty engine: the real R4 builder in production, a fake in tests. */
@FunctionalInterface
public interface EngineFactory {

    MatchboxEngine newEngine();

    /** The production factory: an R4 engine, with {@code hl7.fhir.r4.core} bundled in the matchbox-engine jar. */
    static EngineFactory r4() {
        return r4(TransformLimits.ENGINE_DEFAULTS);
    }

    /** The production factory, with these limits on every engine it builds. */
    static EngineFactory r4(TransformLimits limits) {
        return () -> {
            MatchboxEngine engine = new MatchboxEngine.MatchboxEngineBuilder().getEngineR4();
            limits.applyTo(engine);
            return engine;
        };
    }
}
