package fr.aphp.mapbuilder.service;

import fr.aphp.mapbuilder.model.FhirPathError;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Pattern;
import org.hl7.fhir.model.Base;
import org.hl7.fhir.model.core.BooleanType;
import org.hl7.fhir.model.core.CodeType;
import org.hl7.fhir.model.core.DateTimeType;
import org.hl7.fhir.model.core.DateType;
import org.hl7.fhir.model.core.DecimalType;
import org.hl7.fhir.model.core.IntegerType;
import org.hl7.fhir.model.core.StringType;
import org.hl7.fhir.model.core.TimeType;
import org.hl7.fhir.services.fhirpath.ExpressionNode;
import org.hl7.fhir.services.fhirpath.FHIRPathUtilityClasses.FHIRConstant;

/** The variables of a FHIRPath expression ({@code %name}): which ones need a value, and their values for the engine. */
final class FhirPathVariables {

    // What FHIRPathEngine resolves on its own, besides the prefixes below
    private static final Set<String> STANDARD =
            Set.of("sct", "loinc", "ucum", "resource", "rootResource", "context", "us-zip");
    private static final Pattern STANDARD_PREFIX = Pattern.compile("(vs|cs|ext)-.*", Pattern.DOTALL);

    // The types' own constructors accept anything for these three
    private static final Pattern BOOLEAN = Pattern.compile("true|false");
    private static final Pattern TIME = Pattern.compile("([01]\\d|2[0-3]):[0-5]\\d:([0-5]\\d|60)(\\.\\d+)?");
    private static final Pattern CODE = Pattern.compile("\\S+( \\S+)*");

    // Of a name that is not an identifier: %`a b`
    private static final String DELIMITERS = "`'\"";

    private static final Map<String, Function<String, Base>> TYPES = Map.of(
            "string", StringType::new,
            "integer", IntegerType::new,
            "decimal", DecimalType::new,
            "boolean", value -> new BooleanType(matching(BOOLEAN, value)),
            "date", DateType::new,
            "dateTime", DateTimeType::new,
            "time", value -> new TimeType(matching(TIME, value)),
            "code", value -> new CodeType(matching(CODE, value)));

    /** The types a value can have. */
    static Set<String> types() {
        return TYPES.keySet();
    }

    private FhirPathVariables() {}

    /** The values the engine evaluates the expression with. */
    static Map<String, List<Base>> bind(ExpressionNode expression, Map<String, FhirPathRequest.Variable> variables)
            throws FhirPathError {
        Map<String, List<Base>> values = new HashMap<>();
        for (Map.Entry<String, FhirPathRequest.Variable> variable : variables.entrySet()) {
            String name = variable.getKey();
            List<Base> value = List.of(value(name, variable.getValue()));
            values.put(name, value);
            // The engine looks a delimited name up with its delimiters, and gives an empty result when it misses it
            DELIMITERS.chars().forEach(delimiter -> values.put((char) delimiter + name + (char) delimiter, value));
        }
        // With the validator's host services the engine gives an empty result for an unknown variable, without any
        // error: it has to be found here (#376)
        Set<String> unbound = new LinkedHashSet<>();
        Set<String> defined = new LinkedHashSet<>();
        collect(expression, unbound, defined);
        unbound.removeAll(defined);
        unbound.removeAll(variables.keySet());
        unbound.removeIf(FhirPathVariables::isStandard);
        if (!unbound.isEmpty()) {
            throw new FhirPathError(new ArrayList<>(unbound));
        }
        return values;
    }

    private static Base value(String name, FhirPathRequest.Variable variable) throws FhirPathError {
        if (isStandard(name)) {
            throw new FhirPathError("%" + name + " is a standard constant: it cannot be given a value.", null);
        }
        Function<String, Base> type = TYPES.get(variable.type());
        if (type == null) {
            throw new FhirPathError("The type of %" + name + " is not supported: " + variable.type() + ".", null);
        }
        try {
            return type.apply(variable.value());
        } catch (RuntimeException refused) {
            throw new FhirPathError("The value of %" + name + " is not a valid " + variable.type() + ".", refused);
        }
    }

    private static String matching(Pattern pattern, String value) {
        if (!pattern.matcher(value).matches()) {
            throw new IllegalArgumentException("Does not match " + pattern);
        }
        return value;
    }

    private static boolean isStandard(String name) {
        return STANDARD.contains(name) || STANDARD_PREFIX.matcher(name).matches();
    }

    // The variables used, in the order of the text, and those the expression defines with defineVariable('name', ...)
    private static void collect(ExpressionNode node, Set<String> used, Set<String> defined) {
        if (node == null) {
            return;
        }
        if (node.getKind() == ExpressionNode.Kind.Constant
                && node.getConstant() instanceof FHIRConstant constant
                && constant.getValue().startsWith("%")) {
            used.add(unquoted(constant.getValue().substring(1)));
        }
        List<ExpressionNode> parameters = node.getParameters() == null ? List.of() : node.getParameters();
        if (node.getKind() == ExpressionNode.Kind.Function
                && node.getFunction() == ExpressionNode.Function.DefineVariable
                && !parameters.isEmpty()
                && parameters.get(0).getConstant() != null) {
            defined.add(parameters.get(0).getConstant().primitiveValue());
        }
        for (ExpressionNode parameter : parameters) {
            collect(parameter, used, defined);
        }
        collect(node.getGroup(), used, defined);
        collect(node.getInner(), used, defined);
        collect(node.getOpNext(), used, defined);
    }

    private static String unquoted(String name) {
        boolean quoted = name.length() > 1 && DELIMITERS.indexOf(name.charAt(0)) >= 0;
        return quoted ? name.substring(1, name.length() - 1) : name;
    }
}
