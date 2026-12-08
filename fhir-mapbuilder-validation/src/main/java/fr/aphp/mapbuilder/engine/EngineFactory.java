package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;

/** Builds an empty engine: the real R4 builder in production, a fake in tests. */
@FunctionalInterface
public interface EngineFactory {

    MatchboxEngine newEngine();

    /** The production factory: an R4 engine, with {@code hl7.fhir.r4.core} bundled in the matchbox-engine jar. */
    static EngineFactory r4() {
        return () -> new MatchboxEngine.MatchboxEngineBuilder().getEngineR4();
    }
}
