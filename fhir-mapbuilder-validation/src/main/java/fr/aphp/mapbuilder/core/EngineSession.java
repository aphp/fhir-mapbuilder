package fr.aphp.mapbuilder.core;

import fr.aphp.mapbuilder.core.model.DataInvalidError;
import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.FhirPathError;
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

    /**
     * What an expression gives on the input resource (#376). Its values are complete: none of them needs the engine once
     * the session is closed.
     *
     * @param request the expression, its variables and the group it comes from; the files it names are given as texts
     * @param dataText the text of the data file, in JSON
     * @param fmlText the text of the map the expression comes from, or {@code null}: the variables without a value are
     *     inferred from it (#382). Unlike {@link #parse}, it does not register the map
     * @throws DefinitionMissingError when the type of the data is not in the loaded packages; without a cause, as the
     *     engine's failure may quote the data, which must not reach the log
     */
    FhirPathEvaluation evaluateFhirPath(FhirPathRequest request, String dataText, String fmlText)
            throws DataInvalidError, DefinitionMissingError, FhirPathError;

    @Override
    void close();
}
