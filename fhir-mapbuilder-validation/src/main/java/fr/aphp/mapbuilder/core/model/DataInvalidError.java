package fr.aphp.mapbuilder.core.model;

/**
 * The data file of a FHIRPath evaluation can be read, but the engine cannot parse it: a domain error, shown to the user
 * with the engine's text (ADR 0008).
 */
public class DataInvalidError extends Exception {
    public DataInvalidError(String message, Throwable cause) {
        super(message, cause);
    }
}
