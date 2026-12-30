package fr.aphp.mapbuilder.core.model;

/**
 * The IG package itself could not be loaded: unreadable file, invalid archive, or refused by the engine. Not a domain
 * error (ADR 0004): the message is generic and the cause, which may name the path, goes to the log only.
 */
public class PackageUnloadableError extends Exception {
    public PackageUnloadableError(String message, Throwable cause) {
        super(message, cause);
    }
}
