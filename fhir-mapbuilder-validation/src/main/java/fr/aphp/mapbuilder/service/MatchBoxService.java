package fr.aphp.mapbuilder.service;

import fr.aphp.mapbuilder.core.InputFiles;
import fr.aphp.mapbuilder.core.PackageLoad;
import fr.aphp.mapbuilder.core.RunResult;
import fr.aphp.mapbuilder.core.ValidationRuns;
import fr.aphp.mapbuilder.core.model.DataInvalidError;
import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.FhirPathError;
import fr.aphp.mapbuilder.core.model.FileUnreadableError;
import fr.aphp.mapbuilder.core.model.MissingDefinition;
import fr.aphp.mapbuilder.core.model.PackageUnloadableError;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.core.model.ValidationError;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.engine.MissingDefinitions;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Clock;
import java.util.List;
import java.util.Optional;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.services.elementmodel.Element;
import org.springframework.stereotype.Service;

/**
 * The operations that REST and the agent tools share. The validation run is in the core; the FHIRPath evaluation joins it
 * behind the engine port with #402, and this class goes away.
 */
@Service
public class MatchBoxService {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(MatchBoxService.class);

    private final EngineHolder engineHolder;
    private final ValidationRuns runs;

    public MatchBoxService(EngineHolder engineHolder) {
        this.engineHolder = engineHolder;
        this.runs = new ValidationRuns(engineHolder, Clock.systemDefaultZone());
    }

    /** See {@link ValidationRuns#run}. */
    public RunResult run(String source, String data, String outputFolder)
            throws ParsingError, FileUnreadableError, ValidationError, TransformationError, DefinitionMissingError,
                    IOException {
        return runs.run(source, data, outputFolder);
    }

    /** See {@link ValidationRuns#parse}. */
    public StructureMap parse(String source) throws ParsingError, FileUnreadableError {
        return runs.parse(source);
    }

    /** See {@link EngineHolder#loadPackage}. */
    public PackageLoad resetAndLoadEngine(String packagePath) throws PackageUnloadableError {
        return engineHolder.loadPackage(packagePath);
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
        String data = InputFiles.readData(request.data());
        String fml = request.source() == null ? null : InputFiles.readFml(request.source());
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
}
