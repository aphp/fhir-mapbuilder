package fr.aphp.mapbuilder.core;

import fr.aphp.mapbuilder.core.model.PackageUnloadableError;

/** The port to the FHIR engine (ADR 0012), which is shared by every request. */
public interface Engine {

    /**
     * Opens a session, once no other one is open and no package is being loaded. Use it in a try-with-resources: until
     * it is closed, the engine works for the thread that opened it only (ADR 0011).
     */
    EngineSession open();

    /**
     * Replaces the engine with a new one that holds the IG package and its dependencies (ADR 0009), once the open
     * session is closed. A failed load keeps the previous engine.
     */
    PackageLoad loadPackage(String packagePath) throws PackageUnloadableError;
}
