package fr.aphp.mapbuilder.service;

import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.utilities.validation.ValidationMessage;

/**
 * What a validation run made: the StructureMap it compiled, the transformation result, the quality report messages, the
 * result report, and the files it wrote in the output folder. There is no quality report file when the validator had
 * nothing to say about the map; the result report always has its file.
 */
public record RunResult(
        StructureMap structureMap,
        String transformationResult,
        List<ValidationMessage> qualityReport,
        ResultReport resultReport,
        Path paramsLogFile,
        Path resultFile,
        Optional<Path> qualityReportFile,
        Path resultReportFile) {

    public RunResult {
        qualityReport = List.copyOf(qualityReport);
    }
}
