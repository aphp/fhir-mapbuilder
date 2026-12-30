package fr.aphp.mapbuilder.core;

import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * A FHIRPath evaluation to run (#376), as REST and the agent tool receive it.
 *
 * @param expression the FHIRPath expression, evaluated on the input resource
 * @param data the path of the data file, in JSON
 * @param source the path of the FML file the expression comes from, to infer the variables from it (#382); may be null
 * @param group the group of that map that holds the expression
 * @param variables the values of the map's variables, by name without the {@code %}; none when absent
 */
public record FhirPathRequest(
        String expression, String data, String source, String group, Map<String, Variable> variables) {

    public FhirPathRequest {
        Objects.requireNonNull(expression, "expression");
        Objects.requireNonNull(data, "data");
        // Refuses a null variable too
        variables = variables == null ? Map.of() : Map.copyOf(variables);
    }

    /** The types a variable can have. */
    public static Set<String> variableTypes() {
        return Stream.of(VariableType.values()).map(VariableType::code).collect(Collectors.toUnmodifiableSet());
    }

    /**
     * The value of a variable: a text, or an element of the data file.
     *
     * @param type the FHIR primitive type the text is converted to: {@code string} when absent
     * @param value the text
     * @param path the path of the element, as the candidates of an unbound variable give it, instead of a value
     */
    public record Variable(String type, String value, String path) {

        public Variable {
            if ((value == null) == (path == null)) {
                throw new IllegalArgumentException("A variable has either a value or a path");
            }
            if (path != null && type != null) {
                throw new IllegalArgumentException("A variable with a path has the type of its element");
            }
            type = type == null && path == null ? VariableType.STRING.code() : type;
        }
    }
}
