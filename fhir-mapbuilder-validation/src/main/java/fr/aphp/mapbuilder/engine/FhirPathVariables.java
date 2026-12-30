package fr.aphp.mapbuilder.engine;

import fr.aphp.mapbuilder.core.FhirPathRequest;
import fr.aphp.mapbuilder.core.VariableType;
import fr.aphp.mapbuilder.core.model.FhirPathError;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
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
import org.hl7.fhir.services.elementmodel.Element;

/** The variables of a FHIRPath expression: which ones need a value, and their values for the engine. */
final class FhirPathVariables {

    /**
     * The value of a variable.
     *
     * @param path the path of the element of the data file; {@code null} for any other value
     */
    record Bound(Base value, String path) {}

    // What FHIRPathEngine resolves on its own, besides the prefixes below
    private static final Set<String> STANDARD =
            Set.of("sct", "loinc", "ucum", "resource", "rootResource", "context", "us-zip");
    private static final Pattern STANDARD_PREFIX = Pattern.compile("(vs|cs|ext)-.*", Pattern.DOTALL);

    // The types' own constructors accept anything for these three
    private static final Pattern BOOLEAN = Pattern.compile("true|false");
    private static final Pattern TIME = Pattern.compile("([01]\\d|2[0-3]):[0-5]\\d:([0-5]\\d|60)(\\.\\d+)?");
    private static final Pattern CODE = Pattern.compile("\\S+( \\S+)*");

    // A name the map defines may be the one of a standard constant (`resource`): written without its %, it is still the
    // variable of the map, so it needs a name of its own
    private static final String BARE_PREFIX = "map variable ";

    private final VariableUses uses;
    private final Map<String, Bound> bound = new HashMap<>();

    FhirPathVariables(VariableUses uses) {
        this.uses = uses;
    }

    /** Gives a variable the value the caller asks for. */
    void bind(String name, FhirPathRequest.Variable variable, Element input) throws FhirPathError {
        if (isStandard(name) && !uses.isBare(name)) {
            throw new FhirPathError("%" + name + " is a standard constant: it cannot be given a value.", null);
        }
        if (variable.path() == null) {
            bind(name, new Bound(value(name, variable), null));
            return;
        }
        // Not evaluated: the path of an element is not always a FHIRPath expression (`...value[x]`)
        Element element = MapRules.elements(input).stream()
                .filter(candidate -> variable.path().equals(candidate.getPath()))
                .findFirst()
                .orElseThrow(() ->
                        new FhirPathError("The data file has no element at the path given for %" + name + ".", null));
        bind(name, new Bound(element, element.getPath()));
    }

    void bind(String name, Bound value) {
        bound.put(name, value);
    }

    /**
     * The variables of the expression without a value. With the validator's host services the engine gives an empty
     * result for them, without any error: they have to be found here (#376).
     */
    List<String> missing() {
        return uses.names().stream()
                .filter(name -> !bound.containsKey(name))
                .filter(name -> !isStandard(name) || uses.isBare(name))
                .toList();
    }

    /** The values of the variables the expression uses, in the order of the text. */
    Map<String, Bound> used() {
        Map<String, Bound> used = new LinkedHashMap<>();
        for (String name : uses.names()) {
            if (bound.containsKey(name)) {
                used.put(name, bound.get(name));
            }
        }
        return used;
    }

    /**
     * Rewrites the expression so that it reads all its variables with a {@code %}, and gives the values the engine needs
     * to evaluate it: to call before the evaluation.
     */
    Map<String, List<Base>> rewriteForEngine() {
        uses.makeExplicit(BARE_PREFIX);
        Map<String, List<Base>> values = new HashMap<>();
        bound.forEach((name, given) -> {
            List<Base> value = List.of(given.value());
            values.put(BARE_PREFIX + name, value);
            if (!isStandard(name)) {
                values.put(name, value);
                // The engine looks a delimited name up with its delimiters, and gives an empty result when it misses it
                VariableUses.DELIMITERS
                        .chars()
                        .forEach(delimiter -> values.put((char) delimiter + name + (char) delimiter, value));
            }
        });
        return values;
    }

    private static Base value(String name, FhirPathRequest.Variable variable) throws FhirPathError {
        VariableType type = VariableType.of(variable.type())
                .orElseThrow(() -> new FhirPathError(
                        "The type of %" + name + " is not supported: " + variable.type() + ".", null));
        try {
            return value(type, variable.value());
        } catch (RuntimeException refused) {
            throw new FhirPathError("The value of %" + name + " is not a valid " + variable.type() + ".", refused);
        }
    }

    private static Base value(VariableType type, String text) {
        return switch (type) {
            case STRING -> new StringType(text);
            case INTEGER -> new IntegerType(text);
            case DECIMAL -> new DecimalType(text);
            case BOOLEAN -> new BooleanType(matching(BOOLEAN, text));
            case DATE -> new DateType(text);
            case DATE_TIME -> new DateTimeType(text);
            case TIME -> new TimeType(matching(TIME, text));
            case CODE -> new CodeType(matching(CODE, text));
        };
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
}
