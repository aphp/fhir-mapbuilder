package fr.aphp.mapbuilder.service;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.model.MissingDefinition;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.hl7.fhir.model.core.StructureDefinition;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.r4.model.StructureMap.StructureMapModelMode;
import org.hl7.fhir.r4.model.StructureMap.StructureMapStructureComponent;

/**
 * Looks up the structures a map declares in the engine, once its transformation has failed (#377). Never before: the
 * engine starts with the first source and the first target only, so a map that lacks another one may well run.
 */
final class MissingDefinitions {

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
