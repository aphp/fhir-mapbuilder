package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.core.Engine;
import fr.aphp.mapbuilder.core.ValidationRuns;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.time.Clock;

/** Builds the engines the tests exercise, and the runs on them. */
public final class TestEngines {

    private TestEngines() {}

    /** A real, offline R4 engine, with no package source. */
    public static EngineHolder r4() {
        return new EngineHolder(EngineFactory.r4(), TestPackages.noSource());
    }

    /** This very engine, with no package source. */
    static EngineHolder of(MatchboxEngine engine) {
        return new EngineHolder(() -> engine, TestPackages.noSource());
    }

    public static ValidationRuns runs(Engine engine) {
        return new ValidationRuns(engine, Clock.systemDefaultZone());
    }
}
