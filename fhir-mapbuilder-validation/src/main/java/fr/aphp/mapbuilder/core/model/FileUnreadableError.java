package fr.aphp.mapbuilder.core.model;

/**
 * An input file could not be read. Not a domain error (ADR 0004): the message is generic and the
 * cause, which may name the path, goes to the log only.
 */
public class FileUnreadableError extends Exception {
    public FileUnreadableError(String message, Throwable cause) {
        super(message, cause);
    }
}
