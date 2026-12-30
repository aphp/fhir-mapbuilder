package fr.aphp.mapbuilder.engine;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import fr.aphp.mapbuilder.core.FhirPathEvaluation;
import fr.aphp.mapbuilder.core.FhirPathEvaluation.Item;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.apache.commons.lang3.StringUtils;
import org.hl7.fhir.model.Base;
import org.hl7.fhir.model.Property;
import org.hl7.fhir.model.utilities.formats.OutputStyle;
import org.hl7.fhir.services.context.IWorkerContext;
import org.hl7.fhir.services.elementmodel.Element;
import org.hl7.fhir.services.fhirpath.FHIRPathUtilityClasses.ClassTypeInfo;

/** The engine's FHIRPath values as those of the core, which need no engine: each one as FHIR JSON (#376). */
final class FhirPathValues {

    private static final String RESOURCE_TYPE = "resourceType";

    private FhirPathValues() {}

    static FhirPathEvaluation of(
            List<Base> items, Map<String, FhirPathVariables.Bound> variables, String mapNotUsed, IWorkerContext context)
            throws IOException {
        List<Item> found = new ArrayList<>();
        for (Base item : items) {
            String path = item instanceof Element element ? element.getPath() : null;
            found.add(new Item(item.fhirType(), path, value(item, context)));
        }
        Map<String, Item> used = new LinkedHashMap<>();
        for (Map.Entry<String, FhirPathVariables.Bound> variable : variables.entrySet()) {
            Base value = variable.getValue().value();
            String path = variable.getValue().path();
            used.put(variable.getKey(), new Item(value.fhirType(), path, path == null ? value(value, context) : null));
        }
        return new FhirPathEvaluation(found, used, mapNotUsed);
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
