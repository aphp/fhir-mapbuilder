package fr.aphp.mapbuilder.core;

import fr.aphp.mapbuilder.core.model.DataInvalidError;
import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.FhirPathError;
import fr.aphp.mapbuilder.core.model.FileUnreadableError;
import fr.aphp.mapbuilder.core.model.MissingDefinition;
import fr.aphp.mapbuilder.core.model.PackageUnloadableError;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.core.model.UnboundVariable;
import java.util.List;
import org.slf4j.Logger;

/**
 * What a failure of the validation server is answered as (ADR 0008), without any web framework: REST sends it as
 * {@code application/problem+json}, MCP as a tool result or a protocol error (ADR 0011).
 *
 * <p>Every problem but {@code internal} is a domain problem, which the caller can act on. An internal problem never
 * echoes its cause, which may name a path: that goes to the log only (ADR 0004).
 *
 * @param type the problem type, without its URN prefix
 * @param status the HTTP status that goes with it
 * @param line the 1-based line of a syntax error in the FML or the FHIRPath expression, when the parser gives one
 * @param column the 1-based column of that error, when the parser gives one
 * @param unbound the variables of a FHIRPath expression that have no value, with what the map says of them
 * @param suggestion a change of the map that would give those variables candidates
 * @param mapNotUsed why the map given with a FHIRPath expression could not be used
 * @param missingDefinitions the source and target definitions of the map that are not in the loaded packages, the
 *     blocking one first
 */
public record ValidationServerProblem(
        String type,
        int status,
        String title,
        String detail,
        Integer line,
        Integer column,
        List<UnboundVariable> unbound,
        String suggestion,
        String mapNotUsed,
        List<MissingDefinition> missingDefinitions) {

    public static final String TYPE_PREFIX = "urn:fhir-mapbuilder:problem:";

    private static final String INTERNAL = "internal";

    public ValidationServerProblem {
        unbound = List.copyOf(unbound);
        missingDefinitions = List.copyOf(missingDefinitions);
    }

    public ValidationServerProblem(String type, int status, String title, String detail, Integer line, Integer column) {
        this(type, status, title, detail, line, column, List.of(), null, null, List.of());
    }

    /** The problem a failure is answered as. */
    public static ValidationServerProblem of(Throwable failure) {
        if (failure instanceof ParsingError error) {
            return new ValidationServerProblem(
                    "fml-syntax", 422, "FML syntax error", error.getDetail(), error.getLine(), error.getColumn());
        }
        if (failure instanceof TransformationError error) {
            return withoutPosition("transformation", 422, "Transformation error", error.getMessage());
        }
        if (failure instanceof DefinitionMissingError error) {
            return new ValidationServerProblem(
                    "definition-missing",
                    422,
                    "Missing definition",
                    error.getMessage(),
                    null,
                    null,
                    List.of(),
                    null,
                    null,
                    error.getMissingDefinitions());
        }
        if (failure instanceof FhirPathError error) {
            return new ValidationServerProblem(
                    "fhirpath",
                    422,
                    "FHIRPath error",
                    error.getMessage(),
                    error.getLine(),
                    error.getColumn(),
                    error.getUnboundVariables(),
                    error.getSuggestion(),
                    error.getMapNotUsed(),
                    List.of());
        }
        if (failure instanceof DataInvalidError error) {
            return withoutPosition("data-invalid", 422, "Invalid data file", error.getMessage());
        }
        // Not domain errors in the sense of ADR 0004, but the caller can act on them: the message is generic
        if (failure instanceof FileUnreadableError error) {
            return withoutPosition("file-unreadable", 500, "Input file unreadable", error.getMessage());
        }
        if (failure instanceof PackageUnloadableError error) {
            return withoutPosition("package-unloadable", 500, "IG package unloadable", error.getMessage());
        }
        return new ValidationServerProblem(
                INTERNAL, 500, "Internal error", "Unexpected error. See the validation server logs.", null, null);
    }

    /**
     * Logs the failure of a domain problem with its trace, except for a FHIRPath evaluation: its messages quote the
     * expression, the values or the data, which must not reach the log (#376).
     */
    public void logTo(Logger log, Throwable failure) {
        if (failure instanceof FhirPathError || failure instanceof DataInvalidError) {
            Throwable cause = failure.getCause();
            log.error(
                    "{} ({})",
                    title,
                    cause == null ? "no cause" : cause.getClass().getName());
        } else {
            log.error("{}", title, failure);
        }
    }

    /** A request without the API token, or with another one (ADR 0004, ADR 0011). */
    public static ValidationServerProblem tokenRejected() {
        return withoutPosition(
                "token-rejected", 401, "API token rejected", "The API token does not match the validation server's.");
    }

    /** The full type, as problem+json carries it. */
    public String typeUri() {
        return TYPE_PREFIX + type;
    }

    /** Whether the failure is the server's own, which the caller cannot correct. */
    public boolean internal() {
        return INTERNAL.equals(type);
    }

    private static ValidationServerProblem withoutPosition(String type, int status, String title, String detail) {
        return new ValidationServerProblem(type, status, title, detail, null, null);
    }
}
