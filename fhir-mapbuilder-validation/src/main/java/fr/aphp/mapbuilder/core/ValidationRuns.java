package fr.aphp.mapbuilder.core;

import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.FileUnreadableError;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.core.model.ValidationError;
import java.io.IOException;
import java.time.Clock;
import java.util.List;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.utilities.validation.ValidationMessage;

/** Parses FML files and makes validation runs of them, on the shared engine. */
public final class ValidationRuns {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(ValidationRuns.class);

    private final Engine engine;
    private final Clock clock;

    /** @param clock names the files of each run */
    public ValidationRuns(Engine engine, Clock clock) {
        this.engine = engine;
        this.clock = clock;
    }

    /** The StructureMap of an FML file, which the engine keeps for the maps that import it. */
    public StructureMap parse(String source) throws ParsingError, FileUnreadableError {
        String fml = InputFiles.readFml(source);
        try (EngineSession session = engine.open()) {
            return session.parse(fml);
        }
    }

    /**
     * A validation run: compiles the FML, validates the StructureMap, transforms the data with it, then checks the
     * result, and leaves its files in the output folder. Its state is its own, so runs may be called concurrently. It
     * keeps the engine from the parse to the check of the result: a package load waits for the whole run (ADR 0011).
     */
    public RunResult run(String source, String data, String outputFolder)
            throws ParsingError, FileUnreadableError, ValidationError, TransformationError, DefinitionMissingError,
                    IOException {
        try (EngineSession session = engine.open()) {
            // Named once it has the engine: a run that waited for a package load starts when the load ends
            RunFiles files = RunFiles.startingNow(outputFolder, clock);
            StructureMap structureMap = compile(session, source, files);
            List<ValidationMessage> qualityReport = validate(session, structureMap, files);
            String transformationResult = transform(session, structureMap, data, files);
            ResultReport resultReport = checkResult(session, transformationResult, files);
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
    private static StructureMap compile(EngineSession session, String source, RunFiles files)
            throws ParsingError, FileUnreadableError, IOException {
        log.info("Start Compiling fml");
        StructureMap structureMap = session.parse(InputFiles.readFml(source));
        files.createParamsLog("FML : \n\n" + structureMap + "\n\n");
        log.info("End compiling");
        return structureMap;
    }

    // The quality report: the validator's messages on the StructureMap, written when it has any
    private static List<ValidationMessage> validate(EngineSession session, StructureMap structureMap, RunFiles files)
            throws ValidationError, IOException {
        List<ValidationMessage> qualityReport =
                session.validate(new org.hl7.fhir.r4.formats.JsonParser().composeString(structureMap));
        if (!qualityReport.isEmpty()) {
            files.writeQualityReport(qualityReport);
        }
        return qualityReport;
    }

    // The data transformed with the StructureMap, written to the result file
    private static String transform(EngineSession session, StructureMap structureMap, String data, RunFiles files)
            throws TransformationError, DefinitionMissingError, FileUnreadableError, IOException {
        log.info("Start data transformation");
        String input = InputFiles.readData(data);

        // Writing to the output folder is not part of the transformation: its failures are the server's (ADR 0004)
        files.appendToParamsLog("DATA : \n\n" + input);

        String result;
        try {
            result = session.transform(input, structureMap);
        } catch (TransformationError | DefinitionMissingError error) {
            recordFailure(error.getCause(), files);
            throw error;
        }
        files.writeResult(result);

        log.info("End of transformation");
        return result;
    }

    // The engine's failure stays the one that is answered and logged: failing to record it must not hide it
    private static void recordFailure(Throwable failure, RunFiles files) {
        try {
            files.writeResult("Error during transformation process: " + failure);
        } catch (IOException writeFailure) {
            failure.addSuppressed(writeFailure);
        }
    }

    // The result report, always written. The data is transformed by now: a validator that fails does not fail the run
    private static ResultReport checkResult(EngineSession session, String transformationResult, RunFiles files)
            throws IOException {
        ResultReport report;
        try {
            report = ResultReport.of(resourceType(transformationResult), session.validate(transformationResult));
        } catch (ValidationError | RuntimeException exception) {
            log.error("The validator failed on the transformation result", exception);
            report = ResultReport.notChecked("The validator failed. See the validation server logs.");
        }
        files.writeResultReport(report);
        return report;
    }

    // Null when the result has none
    private static String resourceType(String transformationResult) {
        JsonElement type =
                JsonParser.parseString(transformationResult).getAsJsonObject().get("resourceType");
        return type == null ? null : type.getAsString();
    }
}
