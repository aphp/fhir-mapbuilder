package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;

/** Work done on the engine while the {@link EngineHolder} holds its lock. */
@FunctionalInterface
public interface EngineOperation<T, E extends Exception> {

    T apply(MatchboxEngine engine) throws E;
}
