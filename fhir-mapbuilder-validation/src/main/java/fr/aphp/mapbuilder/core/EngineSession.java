package fr.aphp.mapbuilder.core;

import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.core.model.ValidationError;
import java.util.List;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.utilities.validation.ValidationMessage;

/**
 * Operations that all see the same engine. Each error they declare keeps the engine's failure as its cause. A failure of
 * the server itself (exhausted JVM, broken classpath, failed assertion) comes through as it is (ADR 0008).
 */
public interface EngineSession extends AutoCloseable {

    /** The StructureMap of an FML text. It is registered in the engine, where it replaces the one of the same URL. */
    StructureMap parse(String fml) throws ParsingError;

    /**
     * The validator's findings on a JSON document. It is checked against its own type, a FHIR resource or a logical
     * model, and against the profiles its {@code meta.profile} names.
     *
     * @throws ValidationError when the validator itself failed: it says nothing of the document
     */
    List<ValidationMessage> validate(String json) throws ValidationError;

    /** The data transformed with a map that this engine has parsed, as JSON. */
    String transform(String data, StructureMap map) throws TransformationError, DefinitionMissingError;

    @Override
    void close();
}
