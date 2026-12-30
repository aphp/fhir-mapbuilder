package fr.aphp.mapbuilder.core;

import com.google.gson.JsonElement;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * What a FHIRPath expression gives on the input resource (#376).
 *
 * @param items the items found, in order
 * @param variables the variables the expression uses, by name without the {@code %}, in the order of the text
 * @param mapNotUsed why the map given with the expression could not be used (#382), or {@code null}
 */
public record FhirPathEvaluation(List<Item> items, Map<String, Item> variables, String mapNotUsed) {

    public FhirPathEvaluation {
        items = List.copyOf(items);
        // Not Map.copyOf, which loses the order
        variables = Collections.unmodifiableMap(new LinkedHashMap<>(variables));
    }

    /**
     * A FHIR value.
     *
     * @param type its FHIR type
     * @param path the path of the element of the data file; {@code null} for a computed value
     * @param value the value; {@code null} for a variable that is an element of the data file, which its path is enough
     *     to tell
     */
    public record Item(String type, String path, JsonElement value) {}
}
