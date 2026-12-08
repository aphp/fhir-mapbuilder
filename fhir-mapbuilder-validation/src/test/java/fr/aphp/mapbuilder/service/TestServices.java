package fr.aphp.mapbuilder.service;

import fr.aphp.mapbuilder.engine.EngineFactory;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.packages.TestPackages;

/** Builds the services the tests exercise. */
public final class TestServices {

    private TestServices() {}

    /** A service on a real, offline R4 engine, with no package source. */
    public static MatchBoxService onAnR4Engine() {
        return new MatchBoxService(new EngineHolder(EngineFactory.r4(), TestPackages.noSource()));
    }
}
