package fr.aphp.mapbuilder.service;

import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * A FHIRPath evaluation to run (#376), as REST and the agent tool receive it.
 *
 * @param expression the FHIRPath expression, evaluated on the input resource
 * @param data the path of the data file, in JSON
 * @param variables the values of the map's variables, by name without the {@code %}; none when absent
 */
public record FhirPathRequest(String expression, String data, Map<String, Variable> variables) {

    public FhirPathRequest {
        Objects.requireNonNull(expression, "expression");
        Objects.requireNonNull(data, "data");
        // Refuses a null variable too
        variables = variables == null ? Map.of() : Map.copyOf(variables);
    }

    /** The types a variable can have. */
    public static Set<String> variableTypes() {
        return FhirPathVariables.types();
    }

    /**
     * The value of a variable, as text.
     *
     * @param type the FHIR primitive type the text is converted to: {@code string} when absent
     */
    public record Variable(String type, String value) {

        public Variable {
            Objects.requireNonNull(value, "value");
            type = type == null ? "string" : type;
        }
    }
}
