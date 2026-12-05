package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.model.FileUnreadableError;
import fr.aphp.mapbuilder.model.PackageUnloadableError;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import fr.aphp.mapbuilder.model.ValidationError;
import fr.aphp.mapbuilder.packages.PackageLoad;
import fr.aphp.mapbuilder.service.MatchBoxService;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.hl7.fhir.r4.formats.JsonParser;
import org.hl7.fhir.r4.model.StructureMap;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Failures are answered by {@link ValidationServerProblems} as {@code application/problem+json} (ADR 0008). */
@RestController
@RequestMapping("/api/matchbox")
public class MatchBoxController {
    private static final MediaType FHIR_JSON = new MediaType("application", "fhir+json", StandardCharsets.UTF_8);

    private final MatchBoxService matchBoxService;
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(MatchBoxController.class);

    public MatchBoxController(MatchBoxService matchBoxService) {
        this.matchBoxService = matchBoxService;
    }

    @GetMapping("/validate")
    public ResponseEntity<String> validate(
            @RequestParam String source, @RequestParam String data, @RequestParam String output)
            throws ParsingError, FileUnreadableError, ValidationError, TransformationError, IOException {

        log.info("Get Validate Request, source:{}, data:{}, output:{}", source, data, output);

        matchBoxService.setPaths(output);
        StructureMap structureMap = notNull(matchBoxService.compile(source));
        matchBoxService.validate(structureMap);
        matchBoxService.transform(structureMap, data, output);
        return ResponseEntity.ok("Validation and transformation are OK");
    }

    /**
     * The StructureMap the engine built from the FML, as FHIR JSON (#312): the extension publishes it to the map
     * diagram. Parsing also registers the map in the engine, so the extension calls it once per change.
     */
    @GetMapping("/parse")
    public ResponseEntity<String> parse(@RequestParam String source)
            throws ParsingError, FileUnreadableError, IOException {

        log.info("Get Parsing Request, source:{}", source);

        StructureMap structureMap = notNull(matchBoxService.parse(source));
        return ResponseEntity.ok().contentType(FHIR_JSON).body(new JsonParser().composeString(structureMap));
    }

    /** The IG package and its dependencies (ADR 0009): a dependency that cannot be loaded is reported, not failed. */
    @GetMapping("/resetAndLoadEngine")
    public PackageLoad resetAndLoadEngine(@RequestParam String path) throws PackageUnloadableError {
        log.info("Get Reset And Load Engine Request, path:{}", path);
        return matchBoxService.resetAndLoadEngine(path);
    }

    // A null StructureMap is an engine fault, answered as an internal error: never a success
    private static StructureMap notNull(StructureMap structureMap) {
        if (structureMap == null) {
            throw new IllegalStateException("StructureMap is null!");
        }
        return structureMap;
    }
}
