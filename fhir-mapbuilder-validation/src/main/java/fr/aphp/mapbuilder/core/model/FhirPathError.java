package fr.aphp.mapbuilder.core.model;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;

/**
 * A FHIRPath expression, or the value of one of its variables, was refused: a domain error, shown to the user
 * (ADR 0008).
 *
 * <p>The message is the engine's text or ours. {@code line} and {@code column} are 1-based positions in the
 * expression; both are {@code null} when the engine gives none. {@code unboundVariables} are the variables that have no
 * value, with what the map says of them (#382); it is empty for any other failure.
 */
public class FhirPathError extends Exception {
    private final Integer line;
    private final Integer column;
    // Not a List: an exception is serializable, a List may not be
    private final ArrayList<UnboundVariable> unboundVariables;
    private final String suggestion;
    private final String mapNotUsed;

    public FhirPathError(String message, Integer line, Integer column, Throwable cause) {
        super(message, cause);
        this.line = line;
        this.column = column;
        this.unboundVariables = new ArrayList<>();
        this.suggestion = null;
        this.mapNotUsed = null;
    }

    public FhirPathError(String message, Throwable cause) {
        this(message, null, null, cause);
    }

    /**
     * The expression uses variables that have no value: evaluating it would give an empty result.
     *
     * @param suggestion a change of the map that would give them candidates, or {@code null}
     * @param mapNotUsed why the map given could not be used, or {@code null}
     */
    public FhirPathError(List<UnboundVariable> unboundVariables, String suggestion, String mapNotUsed) {
        super("No value for the variables of the expression: "
                + unboundVariables.stream()
                        .map(variable -> "%" + variable.name())
                        .collect(Collectors.joining(", "))
                + ".");
        this.line = null;
        this.column = null;
        this.unboundVariables = new ArrayList<>(unboundVariables);
        this.suggestion = suggestion;
        this.mapNotUsed = mapNotUsed;
    }

    public Integer getLine() {
        return line;
    }

    public Integer getColumn() {
        return column;
    }

    public List<UnboundVariable> getUnboundVariables() {
        return List.copyOf(unboundVariables);
    }

    public String getSuggestion() {
        return suggestion;
    }

    public String getMapNotUsed() {
        return mapNotUsed;
    }
}
