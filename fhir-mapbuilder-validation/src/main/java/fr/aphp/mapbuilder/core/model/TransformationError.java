package fr.aphp.mapbuilder.core.model;

/**
 * The engine could not transform the data with the map: a domain error, shown to the user (ADR 0008). The message is the
 * engine's own text, followed by the property to change when a limit of the server stopped the transformation (#378).
 * The cause keeps the trace for the log.
 */
public class TransformationError extends Exception {
    public TransformationError(String message, Throwable cause) {
        super(message, cause);
    }
}
