package fr.aphp.mapbuilder.service;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.apache.commons.lang3.StringUtils;
import org.hl7.fhir.model.Base;
import org.hl7.fhir.model.Property;
import org.hl7.fhir.model.utilities.formats.OutputStyle;
import org.hl7.fhir.services.context.IWorkerContext;
import org.hl7.fhir.services.elementmodel.Element;
import org.hl7.fhir.services.fhirpath.FHIRPathUtilityClasses.ClassTypeInfo;

/** The items of a FHIRPath evaluation as JSON: the one answer of the REST API and of the agent tool (#376). */
final class FhirPathJson {

    private static final String RESOURCE_TYPE = "resourceType";

    private static final Gson GSON =
            new GsonBuilder().disableHtmlEscaping().serializeNulls().create();

    private FhirPathJson() {}

    /**
     * {@code {"items":[{"type","path","value"}],"variables":{"<name>":{"type","path"}}}}, without {@code path} for a
     * computed value. A variable that is not an element of the data file has a {@code value} instead of a {@code path}
     * (#382). {@code mapNotUsed} says why the map could not be used, when one was given.
     */
    static String of(
            List<Base> items, Map<String, FhirPathVariables.Bound> variables, String mapNotUsed, IWorkerContext context)
            throws IOException {
        JsonArray array = new JsonArray();
        for (Base item : items) {
            JsonObject json = new JsonObject();
            json.addProperty("type", item.fhirType());
            if (item instanceof Element element && element.getPath() != null) {
                json.addProperty("path", element.getPath());
            }
            json.add("value", value(item, context));
            array.add(json);
        }
        JsonObject answer = new JsonObject();
        answer.add("items", array);
        JsonObject used = new JsonObject();
        for (Map.Entry<String, FhirPathVariables.Bound> variable : variables.entrySet()) {
            Base value = variable.getValue().value();
            JsonObject json = new JsonObject();
            json.addProperty("type", value.fhirType());
            if (variable.getValue().path() == null) {
                json.add("value", value(value, context));
            } else {
                json.addProperty("path", variable.getValue().path());
            }
            used.add(variable.getKey(), json);
        }
        answer.add("variables", used);
        if (mapNotUsed != null) {
            answer.addProperty("mapNotUsed", mapNotUsed);
        }
        return GSON.toJson(answer);
    }

    private static JsonElement value(Base item, IWorkerContext context) throws IOException {
        if (item.isPrimitive()) {
            return primitive(item);
        }
        if (item instanceof Element element) {
            return element(element, context);
        }
        return computed(item, context);
    }

    // As in FHIR JSON: numbers and booleans are not quoted
    private static JsonElement primitive(Base item) {
        String value = item.primitiveValue();
        if (value == null) {
            return JsonNull.INSTANCE;
        }
        return switch (item.fhirType()) {
            case "boolean" -> new JsonPrimitive(Boolean.valueOf(value));
            case "integer", "positiveInt", "unsignedInt", "decimal" -> new JsonPrimitive(new BigDecimal(value));
            default -> new JsonPrimitive(value);
        };
    }

    // An element of the data file. The engine's composer is made for resources: it names the type of any element in a
    // resourceType, which only a resource has
    private static JsonElement element(Element element, IWorkerContext context) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        new org.hl7.fhir.services.elementmodel.JsonParser(context).compose(element, out, OutputStyle.NORMAL, null);
        JsonObject json =
                JsonParser.parseString(out.toString(StandardCharsets.UTF_8)).getAsJsonObject();
        boolean root = element.getPath() != null && !element.getPath().contains(".");
        if (!root && !element.isResource() && element.getNamedChildValue(RESOURCE_TYPE) == null) {
            json.remove(RESOURCE_TYPE);
        }
        return json;
    }

    // A value the expression built, such as a quantity
    private static JsonObject computed(Base item, IWorkerContext context) throws IOException {
        JsonObject json = new JsonObject();
        if (item instanceof ClassTypeInfo) {
            // type() gives it no children, only named values
            for (String name : List.of("namespace", "name")) {
                for (Base value : item.getNamedValue(name, false)) {
                    json.add(name, value(value, context));
                }
            }
            return json;
        }
        for (Property property : item.getChildren()) {
            if (property.getValues().isEmpty()) {
                continue;
            }
            String name = property.getName();
            if (name.endsWith("[x]")) {
                name = StringUtils.removeEnd(name, "[x]")
                        + StringUtils.capitalize(property.getValues().get(0).fhirType());
            }
            if (property.isList()) {
                JsonArray values = new JsonArray();
                for (Base value : property.getValues()) {
                    values.add(value(value, context));
                }
                json.add(name, values);
            } else {
                json.add(name, value(property.getValues().get(0), context));
            }
        }
        return json;
    }
}
