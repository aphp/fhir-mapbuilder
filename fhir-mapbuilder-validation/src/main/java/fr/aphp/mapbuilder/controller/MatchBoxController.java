package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.model.FileUnreadableError;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import fr.aphp.mapbuilder.model.ValidationError;
import fr.aphp.mapbuilder.service.MatchBoxService;
import java.io.IOException;
import java.util.List;
import org.hl7.fhir.r4.model.StructureMap;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Failures are answered by {@link ValidationServerProblems} as {@code application/problem+json} (ADR 0008). */
@RestController
@RequestMapping("/api/matchbox")
public class MatchBoxController {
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
        StructureMap structureMap = matchBoxService.compile(source);
        if (structureMap == null) {
            throw new IllegalStateException("StructureMap is null!");
        }
        matchBoxService.validate(structureMap);
        matchBoxService.transform(structureMap, data, output);
        return ResponseEntity.ok("Validation and transformation are OK");
    }

    @GetMapping("/parse")
    public ResponseEntity<String> parse(@RequestParam String source)
            throws ParsingError, FileUnreadableError, IOException {

        log.info("Get Parsing Request, source:{}", source);

        matchBoxService.parse(source);
        return ResponseEntity.ok("structureMap is parsed!");
    }

    @GetMapping("/resetAndLoadEngine")
    public ResponseEntity<Boolean> path(@RequestParam String path) {
        boolean result = this.matchBoxService.resetAndLoadEngine(List.of(path));
        return ResponseEntity.ok(result);
    }
}
