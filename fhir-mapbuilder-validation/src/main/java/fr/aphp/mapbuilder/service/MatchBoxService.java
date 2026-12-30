package fr.aphp.mapbuilder.service;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import com.google.gson.JsonElement;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.engine.TransformLimits;
import fr.aphp.mapbuilder.model.DataInvalidError;
import fr.aphp.mapbuilder.model.DefinitionMissingError;
import fr.aphp.mapbuilder.model.FhirPathError;
import fr.aphp.mapbuilder.model.FileUnreadableError;
import fr.aphp.mapbuilder.model.MissingDefinition;
import fr.aphp.mapbuilder.model.PackageUnloadableError;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import fr.aphp.mapbuilder.model.ValidationError;
import fr.aphp.mapbuilder.packages.PackageLoad;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.hl7.fhir.exceptions.FHIRException;
import org.hl7.fhir.model.utilities.formats.FhirFormat;
import org.hl7.fhir.r4.formats.JsonParser;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.services.elementmodel.Element;
import org.hl7.fhir.services.fhirpath.FHIRLexer;
import org.hl7.fhir.utilities.validation.ValidationMessage;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class MatchBoxService {

    private final EngineHolder engineHolder;
    private final Clock clock;
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(MatchBoxService.class);

    @Autowired
    public MatchBoxService(EngineHolder engineHolder) {
        this(engineHolder, Clock.systemDefaultZone());
    }

    // The clock names the files of each run
    MatchBoxService(EngineHolder engineHolder, Clock clock) {
        this.engineHolder = engineHolder;
        this.clock = clock;
    }

    /**
     * A validation run: compiles the FML, validates the StructureMap, transforms the data with it, then checks the
     * result, and leaves its files in the output folder. Its state is its own, so runs may be called concurrently. It
     * keeps the engine from the parse to the check of the result: a package load waits for the whole run (ADR 0011).
     */
    public RunResult run(String source, String data, String outputFolder)
            throws ParsingError, FileUnreadableError, ValidationError, TransformationError, DefinitionMissingError,
                    IOException {
        try (EngineHolder.Hold held = engineHolder.hold()) {
            // Named once it has the engine: a run that waited for a package load starts when the load ends
            RunFiles files = RunFiles.startingNow(outputFolder, clock);
            StructureMap structureMap = compile(source, files);
            List<ValidationMessage> qualityReport = validate(structureMap, files);
            String transformationResult = transform(structureMap, data, files);
            ResultReport resultReport = checkResult(transformationResult, files);
            log.info("All files can be found inside {}", files.folder());
            return new RunResult(
                    structureMap,
                    transformationResult,
                    qualityReport,
                    resultReport,
                    files.paramsLog(),
                    files.result(),
                    files.writtenQualityReport(),
                    files.resultReport());
        }
    }

    // A parse error passes through as is: it carries the position the extension shows (ADR 0008)
    private StructureMap compile(String source, RunFiles files) throws ParsingError, FileUnreadableError, IOException {
        log.info("Start Compiling fml");
        StructureMap sm = parse(source);
        files.createParamsLog("FML : \n\n" + sm + "\n\n");
        log.info("End compiling");
        return sm;
    }

    public StructureMap parse(String source) throws ParsingError, FileUnreadableError {
        String content = readFml(source);

        // Parsing registers the map: the engine is written to, so the parse and the registration run as one operation
        return engineHolder.withEngine(engine -> {
            StructureMap sm;
            try {
                sm = engine.parseMap(content);
            } catch (FHIRException exception) {
                // Only the parser's FHIRException says something about the map; any other failure is the server's
                throw parsingError(exception);
            } catch (IOException exception) {
                // The operation may throw one checked type only: a failed read inside it becomes an
                // UncheckedIOException, which the controller answers as "internal" (ADR 0008)
                throw new UncheckedIOException(exception);
            }
            register(engine, sm);
            return sm;
        });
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

    // The quality report: the validator's messages on the StructureMap, written when it has any
    private List<ValidationMessage> validate(StructureMap structureMap, RunFiles files) throws ValidationError {
        try {
            final List<ValidationMessage> qualityReport = findings(new JsonParser().composeString(structureMap));

            if (!qualityReport.isEmpty()) {
                files.writeQualityReport(qualityReport);
            }
            return qualityReport;

        } catch (Exception exception) {
            throw new ValidationError("Error during validation process", exception);
        }
    }

    // The validator's findings on a JSON document. No profile is given: it is checked against its own type, a FHIR
    // resource or a logical model, and against the profiles its meta.profile names
    private List<ValidationMessage> findings(String json) throws Exception {
        final ByteArrayInputStream stream = new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8));
        return engineHolder.withEngine(engine -> engine.validate(FhirFormat.JSON, stream, (String) null));
    }

    // The result report, always written. The data is transformed by now: a validator that fails does not fail the run
    private ResultReport checkResult(String transformationResult, RunFiles files) throws IOException {
        ResultReport report;
        try {
            report = ResultReport.of(resourceType(transformationResult), findings(transformationResult));
        } catch (VirtualMachineError | LinkageError | AssertionError serverFailure) {
            // The server's failure, not the result's: "internal", as for the transformation (ADR 0008)
            throw serverFailure;
        } catch (Exception | Error exception) {
            log.error("The validator failed on the transformation result", exception);
            report = ResultReport.notChecked("The validator failed. See the validation server logs.");
        }
        files.writeResultReport(report);
        return report;
    }

    // Null when the result has none
    private static String resourceType(String transformationResult) {
        JsonElement type = com.google.gson.JsonParser.parseString(transformationResult)
                .getAsJsonObject()
                .get("resourceType");
        return type == null ? null : type.getAsString();
    }

    // The data transformed with the StructureMap, written to the result file
    private String transform(final StructureMap structureMap, String data, RunFiles files)
            throws TransformationError, DefinitionMissingError, FileUnreadableError, IOException {
        log.info("Start data transformation");
        final String stringData = readData(data);

        // Writing to the output folder is not part of the transformation: its failures are the server's (ADR 0004)
        files.appendToParamsLog("DATA : \n\n" + stringData);

        final String result;
        try {
            result = engineHolder.withEngine(engine -> engine.transform(stringData, true, structureMap.getUrl(), true));
        } catch (VirtualMachineError | LinkageError | AssertionError serverFailure) {
            // An exhausted JVM, a broken classpath or a failed assertion is the server's failure, not the map's: it
            // stays "internal" (ADR 0008)
            throw serverFailure;
        } catch (Exception | Error exception) {
            // The engine refuses some maps with a bare java.lang.Error ("Cannot set property X on Y", #296)
            recordFailure(exception, files);
            List<MissingDefinition> missing = definitionsBehind(exception, structureMap);
            if (!missing.isEmpty()) {
                throw new DefinitionMissingError(missing, exception);
            }
            throw transformationError(exception);
        }
        files.writeResult(result);

        log.info("End of transformation");
        return result;
    }

    // The definitions behind the failure are looked up, never read from the engine's text, which changes between
    // versions (#377). A lookup that fails must not hide the failure either: it stays a transformation error
    private List<MissingDefinition> definitionsBehind(Throwable failure, StructureMap structureMap) {
        try {
            return engineHolder.withEngine(engine -> MissingDefinitions.behindFailure(engine, structureMap));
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

    // The engine's failure stays the one that is answered and logged: failing to record it must not hide it
    private static void recordFailure(Throwable failure, RunFiles files) {
        try {
            files.writeResult("Error during transformation process: " + failure);
        } catch (IOException writeFailure) {
            failure.addSuppressed(writeFailure);
        }
    }

    /**
     * A FHIRPath evaluation (#376): one expression on the input resource of a data file, without running any map. When
     * the request names the FML file, the variables are inferred from its rules (#382); the map is not registered in the
     * engine. It writes no file and logs neither the expression nor the values. The answer is JSON:
     * {@code {"items":[...],"variables":{...}}}.
     */
    public String evaluateFhirPath(FhirPathRequest request)
            throws FileUnreadableError, DataInvalidError, DefinitionMissingError, FhirPathError, IOException {
        log.info("Start FHIRPath evaluation");
        String data = readData(request.data());
        String fml = request.source() == null ? null : readFml(request.source());
        // Held for both operations: they must see the same engine
        try (EngineHolder.Hold held = engineHolder.hold()) {
            return evaluate(request, parseInput(data), fml);
        }
    }

    // As for a transformation, the definition behind the failure is looked up, never read from the engine's text
    private Element parseInput(String data) throws DataInvalidError, DefinitionMissingError {
        try {
            return engineHolder.withEngine(engine -> FhirPathEvaluator.parseData(engine, data));
        } catch (DataInvalidError invalid) {
            Optional<MissingDefinition> missing;
            try {
                missing = engineHolder.withEngine(engine -> MissingDefinitions.ofData(engine, data));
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

    private String evaluate(FhirPathRequest request, Element input, String fml) throws FhirPathError {
        return engineHolder.withEngine(engine -> {
            try {
                return FhirPathEvaluator.evaluate(engine, input, request, fml);
            } catch (IOException exception) {
                throw new UncheckedIOException(exception);
            }
        });
    }

    private static String readFml(String source) throws FileUnreadableError {
        try {
            return Files.readString(Path.of(source));
        } catch (Exception exception) {
            throw new FileUnreadableError("The FML file could not be read. See the validation server logs.", exception);
        }
    }

    private static String readData(String data) throws FileUnreadableError {
        try {
            return Files.readString(Path.of(data));
        } catch (Exception exception) {
            throw new FileUnreadableError(
                    "The data file could not be read. See the validation server logs.", exception);
        }
    }

    /** A new engine with the IG package and its dependencies (ADR 0009); a failed load keeps the previous engine. */
    public PackageLoad resetAndLoadEngine(String packagePath) throws PackageUnloadableError {
        return engineHolder.replace(packagePath);
    }

    // A map parsed again replaces the one registered under its URL
    private static void register(MatchboxEngine engine, StructureMap sm) {
        if (engine.getContext().hasResource(org.hl7.fhir.model.fml.StructureMap.class, sm.getUrl())) {
            engine.getContext()
                    .dropResource(
                            engine.getContext().fetchResource(org.hl7.fhir.model.fml.StructureMap.class, sm.getUrl()));
        }
        engine.addCanonicalResource(sm);
    }
}
