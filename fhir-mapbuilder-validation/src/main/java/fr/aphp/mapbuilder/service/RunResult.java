package fr.aphp.mapbuilder.service;

import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.utilities.validation.ValidationMessage;

/**
 * What a validation run made: the StructureMap it compiled, the transformation result, the quality report messages, and
 * the files it wrote in the output folder. There is no quality report file when the validator had nothing to say.
 */
public record RunResult(
        StructureMap structureMap,
        String transformationResult,
        List<ValidationMessage> qualityReport,
        Path paramsLogFile,
        Path resultFile,
        Optional<Path> qualityReportFile) {

    public RunResult {
        qualityReport = List.copyOf(qualityReport);
    }
}
