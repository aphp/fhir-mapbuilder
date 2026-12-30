package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import fr.aphp.mapbuilder.core.model.MissingDefinition;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.stream.Stream;
import org.hl7.fhir.model.core.StructureDefinition;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.r4.model.StructureMap.StructureMapModelMode;
import org.hl7.fhir.r4.model.StructureMap.StructureMapStructureComponent;

/**
 * Looks up in the engine the structures a map declares, once its transformation has failed (#377), or the type of a data
 * file, once its parsing has failed. Never before: the engine starts a transformation with the first source and the
 * first target only, so a map that lacks another one may well run.
 */
public final class MissingDefinitions {

    private MissingDefinitions() {}

    /**
     * The absent source and target definitions, the blocking one first: the first source, else the first target. Empty
     * when both are present, even if another one is absent: the failure then has another cause.
     */
    static List<MissingDefinition> behindFailure(MatchboxEngine engine, StructureMap map) {
        Optional<MissingDefinition> blocking = firstDeclared(map, StructureMapModelMode.SOURCE)
                .filter(first -> isAbsent(engine, first))
                .or(() -> firstDeclared(map, StructureMapModelMode.TARGET).filter(first -> isAbsent(engine, first)));
        if (blocking.isEmpty()) {
            return List.of();
        }
        List<MissingDefinition> missing = new ArrayList<>(List.of(blocking.get()));
        map.getStructure().stream()
                .filter(structure -> structure.getMode() == StructureMapModelMode.SOURCE
                        || structure.getMode() == StructureMapModelMode.TARGET)
                .map(MissingDefinitions::definition)
                .distinct()
                .filter(definition -> !missing.contains(definition) && isAbsent(engine, definition))
                .forEachOrdered(missing::add);
        return missing;
    }

    /**
     * The definition of the {@code resourceType} of a data file, a name or a canonical URL, when no loaded one could be
     * it. Empty when the file is not JSON or gives no type: the failure then has another cause.
     */
    public static Optional<MissingDefinition> ofData(MatchboxEngine engine, String data) {
        return resourceType(data)
                .filter(type -> engine.getContext().fetchResourcesByType(StructureDefinition.class).stream()
                        .noneMatch(definition -> defines(definition, type)))
                .map(type -> new MissingDefinition(type, StructureMapModelMode.SOURCE.toCode()));
    }

    private static Optional<String> resourceType(String data) {
        try {
            return JsonParser.parseString(data) instanceof JsonObject object
                            && object.get("resourceType") instanceof JsonPrimitive type
                            && type.isString()
                    ? Optional.of(type.getAsString()).filter(name -> !name.isBlank())
                    : Optional.empty();
        } catch (JsonParseException notJson) {
            return Optional.empty();
        }
    }

    // The type of a logical model is a name or a URL, and its instances may give the last part of the URL only
    private static boolean defines(StructureDefinition definition, String type) {
        return Stream.of(definition.getType(), definition.getUrl())
                .filter(Objects::nonNull)
                .anyMatch(known -> known.equals(type) || known.endsWith("/" + type));
    }

    private static Optional<MissingDefinition> firstDeclared(StructureMap map, StructureMapModelMode mode) {
        return map.getStructure().stream()
                .filter(structure -> structure.getMode() == mode)
                .findFirst()
                .map(MissingDefinitions::definition);
    }

    private static MissingDefinition definition(StructureMapStructureComponent structure) {
        return new MissingDefinition(structure.getUrl(), structure.getMode().toCode());
    }

    private static boolean isAbsent(MatchboxEngine engine, MissingDefinition definition) {
        return engine.getContext().fetchResource(StructureDefinition.class, definition.url()) == null;
    }
}
