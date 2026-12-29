package fr.aphp.mapbuilder.model;

import java.util.List;

/**
 * A FHIRPath expression, or the value of one of its variables, was refused: a domain error, shown to the user
 * (ADR 0008).
 *
 * <p>The message is the engine's text or ours. {@code line} and {@code column} are 1-based positions in the
 * expression; both are {@code null} when the engine gives none. {@code unboundVariables} names the variables that have
 * no value; it is empty for any other failure.
 */
public class FhirPathError extends Exception {
    private final Integer line;
    private final Integer column;
    // An array: an exception is serializable, a List may not be
    private final String[] unboundVariables;

    public FhirPathError(String message, Integer line, Integer column, Throwable cause) {
        super(message, cause);
        this.line = line;
        this.column = column;
        this.unboundVariables = new String[0];
    }

    public FhirPathError(String message, Throwable cause) {
        this(message, null, null, cause);
    }

    /** The expression uses variables that have no value: evaluating it would give an empty result. */
    public FhirPathError(List<String> unboundVariables) {
        super("No value for the variables of the expression: %" + String.join(", %", unboundVariables) + ".");
        this.line = null;
        this.column = null;
        this.unboundVariables = unboundVariables.toArray(String[]::new);
    }

    public Integer getLine() {
        return line;
    }

    public Integer getColumn() {
        return column;
    }

    public List<String> getUnboundVariables() {
        return List.of(unboundVariables);
    }
}
