package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.core.Engine;
import fr.aphp.mapbuilder.core.FhirPathEvaluations;
import fr.aphp.mapbuilder.engine.TestEngines;

/** Builds the REST API the tests exercise, as the server's configuration does. */
public final class TestControllers {

    private TestControllers() {}

    public static MatchBoxController on(Engine engine) {
        return new MatchBoxController(TestEngines.runs(engine), new FhirPathEvaluations(engine), engine);
    }
}
