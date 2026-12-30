package fr.aphp.mapbuilder.core.model;

/**
 * The validation engine itself failed. Not a finding about the map (those go to {@code qa.json}):
 * the response stays generic and the cause goes to the log.
 */
public class ValidationError extends Exception {
    public ValidationError(String message, Throwable cause) {
        super(message, cause);
    }
}
