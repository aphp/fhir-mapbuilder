package fr.aphp.mapbuilder.core;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

/** A FHIRPath evaluation as JSON: the one answer of the REST API and of the agent tool (#376). */
public final class FhirPathJson {

    private static final Gson GSON =
            new GsonBuilder().disableHtmlEscaping().serializeNulls().create();

    private FhirPathJson() {}

    /**
     * {@code {"items":[{"type","path","value"}],"variables":{"<name>":{"type","path"}}}}, without {@code path} for a
     * computed value. A variable that is not an element of the data file has a {@code value} instead of a {@code path}
     * (#382). {@code mapNotUsed} says why the map could not be used, when one was given.
     */
    public static String of(FhirPathEvaluation evaluation) {
        JsonArray items = new JsonArray();
        evaluation.items().forEach(item -> items.add(tree(item)));
        JsonObject variables = new JsonObject();
        evaluation.variables().forEach((name, item) -> variables.add(name, tree(item)));
        JsonObject json = new JsonObject();
        json.add("items", items);
        json.add("variables", variables);
        if (evaluation.mapNotUsed() != null) {
            json.addProperty("mapNotUsed", evaluation.mapNotUsed());
        }
        return GSON.toJson(json);
    }

    private static JsonObject tree(FhirPathEvaluation.Item item) {
        JsonObject json = new JsonObject();
        json.addProperty("type", item.type());
        if (item.path() != null) {
            json.addProperty("path", item.path());
        }
        if (item.value() != null) {
            json.add("value", item.value());
        }
        return json;
    }
}
