package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.core.Engine;
import fr.aphp.mapbuilder.core.FhirPathEvaluations;
import fr.aphp.mapbuilder.core.FhirPathJson;
import fr.aphp.mapbuilder.core.FhirPathRequest;
import fr.aphp.mapbuilder.core.PackageLoadJson;
import fr.aphp.mapbuilder.core.RunJson;
import fr.aphp.mapbuilder.core.ValidationRuns;
import fr.aphp.mapbuilder.core.model.DataInvalidError;
import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.FhirPathError;
import fr.aphp.mapbuilder.core.model.FileUnreadableError;
import fr.aphp.mapbuilder.core.model.PackageUnloadableError;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.core.model.ValidationError;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.hl7.fhir.r4.formats.JsonParser;
import org.hl7.fhir.r4.model.StructureMap;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Failures are answered by {@link ValidationServerProblems} as {@code application/problem+json} (ADR 0008). */
@RestController
@RequestMapping("/api/matchbox")
public class MatchBoxController {
    private static final MediaType FHIR_JSON = new MediaType("application", "fhir+json", StandardCharsets.UTF_8);

    private final ValidationRuns runs;
    private final FhirPathEvaluations evaluations;
    private final Engine engine;
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(MatchBoxController.class);

    public MatchBoxController(ValidationRuns runs, FhirPathEvaluations evaluations, Engine engine) {
        this.runs = runs;
        this.evaluations = evaluations;
        this.engine = engine;
    }

    /** The validation run, in the same JSON as the {@code validate_structure_map} agent tool (#375). */
    @GetMapping("/validate")
    public ResponseEntity<String> validate(
            @RequestParam String source, @RequestParam String data, @RequestParam String output)
            throws ParsingError, FileUnreadableError, ValidationError, TransformationError, DefinitionMissingError,
                    IOException {

        log.info("Get Validate Request, source:{}, data:{}, output:{}", source, data, output);

        String run = RunJson.of(runs.run(source, data, output));
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(run);
    }

    /**
     * The StructureMap the engine built from the FML, as FHIR JSON (#312): the extension publishes it to the map
     * diagram. Parsing also registers the map in the engine, so the extension calls it once per change.
     */
    @GetMapping("/parse")
    public ResponseEntity<String> parse(@RequestParam String source)
            throws ParsingError, FileUnreadableError, IOException {

        log.info("Get Parsing Request, source:{}", source);

        StructureMap structureMap = runs.parse(source);
        return ResponseEntity.ok().contentType(FHIR_JSON).body(new JsonParser().composeString(structureMap));
    }

    /**
     * The items a FHIRPath expression gives on a data file (#376), in the same JSON as the {@code evaluate_fhirpath}
     * agent tool. A POST, unlike the others: the expression and the values must not end up in a logged URL.
     */
    @PostMapping("/evaluateFhirPath")
    public ResponseEntity<String> evaluateFhirPath(@RequestBody FhirPathRequest request)
            throws FileUnreadableError, DataInvalidError, DefinitionMissingError, FhirPathError {

        log.info("Get FHIRPath Evaluation Request, data:{}", request.data());

        String items = FhirPathJson.of(evaluations.evaluate(request));
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(items);
    }

    /** The IG package and its dependencies (ADR 0009): a dependency that cannot be loaded is reported, not failed. */
    @GetMapping("/resetAndLoadEngine")
    public ResponseEntity<String> resetAndLoadEngine(@RequestParam String path) throws PackageUnloadableError {
        log.info("Get Reset And Load Engine Request, path:{}", path);
        String load = PackageLoadJson.of(engine.loadPackage(path));
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(load);
    }
}
