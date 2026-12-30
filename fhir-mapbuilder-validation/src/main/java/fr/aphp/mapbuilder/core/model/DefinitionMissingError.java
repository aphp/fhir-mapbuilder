package fr.aphp.mapbuilder.core.model;

import java.util.List;

/**
 * A transformation failed, and the first source or the first target structure of the map is not in the loaded packages,
 * or the data file of a FHIRPath evaluation is of a type that is not: a domain error, shown to the user (ADR 0008, #377).
 *
 * <p>The message is ours and names the blocking definition; the engine's failure is the cause, for the log. A FHIRPath
 * evaluation gives none, since it may quote the data.
 */
public class DefinitionMissingError extends Exception {
    // An array: an exception is serializable, a List may not be
    private final MissingDefinition[] missingDefinitions;

    /** @param missingDefinitions the absent definitions, at least one, the blocking one first */
    public DefinitionMissingError(List<MissingDefinition> missingDefinitions, Throwable cause) {
        super("StructureDefinition " + missingDefinitions.get(0).url() + " is not in the loaded packages.", cause);
        this.missingDefinitions = missingDefinitions.toArray(MissingDefinition[]::new);
    }

    public List<MissingDefinition> getMissingDefinitions() {
        return List.of(missingDefinitions);
    }
}
