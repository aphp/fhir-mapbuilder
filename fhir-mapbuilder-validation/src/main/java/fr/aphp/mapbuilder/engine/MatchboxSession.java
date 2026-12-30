package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.core.EngineSession;
import fr.aphp.mapbuilder.core.FhirPathEvaluation;
import fr.aphp.mapbuilder.core.FhirPathRequest;
import fr.aphp.mapbuilder.core.model.DataInvalidError;
import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.FhirPathError;
import fr.aphp.mapbuilder.core.model.MissingDefinition;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.core.model.ValidationError;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.hl7.fhir.exceptions.FHIRException;
import org.hl7.fhir.model.utilities.formats.FhirFormat;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.services.elementmodel.Element;
import org.hl7.fhir.services.fhirpath.FHIRLexer;
import org.hl7.fhir.utilities.validation.ValidationMessage;

/** The operations of a session on Matchbox, and its failures sorted into the errors of the core (ADR 0008, ADR 0012). */
final class MatchboxSession implements EngineSession {

    private final MatchboxEngine engine;
    private final EngineHolder.Hold hold;

    /** @param hold the engine's lock, held by this thread and released when the session is closed */
    MatchboxSession(MatchboxEngine engine, EngineHolder.Hold hold) {
        this.engine = engine;
        this.hold = hold;
    }

    @Override
    public StructureMap parse(String fml) throws ParsingError {
        StructureMap map;
        try {
            map = engine.parseMap(fml);
        } catch (FHIRException exception) {
            // Only the parser's FHIRException says something about the map; any other failure is the server's
            throw parsingError(exception);
        } catch (IOException exception) {
            // Not a map error either: answered as "internal" (ADR 0008)
            throw new UncheckedIOException(exception);
        }
        register(map);
        return map;
    }

    // The parser's text and, for a lexer error, its position. The lexer prefixes its message with "Error @<l>, <c>: ",
    // which the position already says.
    private static ParsingError parsingError(FHIRException exception) {
        String message = Objects.requireNonNullElse(exception.getMessage(), "The FML parser rejected the map.");
        Integer line = null;
        Integer column = null;
        String detail = message;
        if (exception instanceof FHIRLexer.FHIRLexerException lexerError && lexerError.getLocation() != null) {
            line = lexerError.getLocation().getLine();
            column = lexerError.getLocation().getColumn();
            detail = LexerErrors.withoutPosition(lexerError);
        }
        return new ParsingError("Error during parsing process: " + message, detail, line, column, exception);
    }

    // A map parsed again replaces the one registered under its URL
    private void register(StructureMap map) {
        if (engine.getContext().hasResource(org.hl7.fhir.model.fml.StructureMap.class, map.getUrl())) {
            engine.getContext()
                    .dropResource(
                            engine.getContext().fetchResource(org.hl7.fhir.model.fml.StructureMap.class, map.getUrl()));
        }
        engine.addCanonicalResource(map);
    }

    @Override
    public List<ValidationMessage> validate(String json) throws ValidationError {
        try {
            return engine.validate(
                    FhirFormat.JSON, new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)), (String) null);
        } catch (VirtualMachineError | LinkageError | AssertionError serverFailure) {
            // The server's failure, not the validator's: "internal", as for the transformation (ADR 0008)
            throw serverFailure;
        } catch (Exception | Error exception) {
            throw new ValidationError("Error during validation process", exception);
        }
    }

    @Override
    public String transform(String data, StructureMap map) throws TransformationError, DefinitionMissingError {
        try {
            return engine.transform(data, true, map.getUrl(), true);
        } catch (VirtualMachineError | LinkageError | AssertionError serverFailure) {
            // An exhausted JVM, a broken classpath or a failed assertion is the server's failure, not the map's: it
            // stays "internal" (ADR 0008)
            throw serverFailure;
        } catch (Exception | Error exception) {
            // The engine refuses some maps with a bare java.lang.Error ("Cannot set property X on Y", #296)
            List<MissingDefinition> missing = definitionsBehind(exception, map);
            if (!missing.isEmpty()) {
                throw new DefinitionMissingError(missing, exception);
            }
            throw transformationError(exception);
        }
    }

    // The definitions behind the failure are looked up, never read from the engine's text, which changes between
    // versions (#377). A lookup that fails must not hide the failure either: it stays a transformation error
    private List<MissingDefinition> definitionsBehind(Throwable failure, StructureMap map) {
        try {
            return MissingDefinitions.behindFailure(engine, map);
        } catch (RuntimeException lookupFailure) {
            failure.addSuppressed(lookupFailure);
            return List.of();
        }
    }

    private static TransformationError transformationError(Throwable exception) {
        String message = Objects.requireNonNullElse(
                exception.getMessage(), "The engine could not transform the data with the map.");
        String hint = TransformLimits.propertyBehind(message)
                .map(property -> ". The " + property + " property of the validation server sets this limit.")
                .orElse("");
        return new TransformationError(message + hint, exception);
    }

    @Override
    public FhirPathEvaluation evaluateFhirPath(FhirPathRequest request, String dataText, String fmlText)
            throws DataInvalidError, DefinitionMissingError, FhirPathError {
        Element input = parseInput(dataText);
        try {
            return FhirPathEvaluator.evaluate(engine, input, request, fmlText);
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
    }

    // As for a transformation, the definition behind the failure is looked up, never read from the engine's text
    private Element parseInput(String data) throws DataInvalidError, DefinitionMissingError {
        try {
            return FhirPathEvaluator.parseData(engine, data);
        } catch (DataInvalidError invalid) {
            Optional<MissingDefinition> missing;
            try {
                missing = MissingDefinitions.ofData(engine, data);
            } catch (RuntimeException lookupFailure) {
                invalid.addSuppressed(lookupFailure);
                throw invalid;
            }
            if (missing.isPresent()) {
                // Without the engine's failure: it may quote the data, which must not reach the log (#376)
                throw new DefinitionMissingError(List.of(missing.get()), null);
            }
            throw invalid;
        }
    }

    @Override
    public void close() {
        hold.close();
    }
}
