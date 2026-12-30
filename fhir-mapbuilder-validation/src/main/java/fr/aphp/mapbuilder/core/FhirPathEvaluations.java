package fr.aphp.mapbuilder.core;

import fr.aphp.mapbuilder.core.model.DataInvalidError;
import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.FhirPathError;
import fr.aphp.mapbuilder.core.model.FileUnreadableError;

/** Evaluates FHIRPath expressions on data files, on the shared engine. */
public final class FhirPathEvaluations {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(FhirPathEvaluations.class);

    private final Engine engine;

    public FhirPathEvaluations(Engine engine) {
        this.engine = engine;
    }

    /**
     * A FHIRPath evaluation (#376): one expression on the input resource of a data file, without running any map. When
     * the request names the FML file, the variables are inferred from its rules (#382). It writes no file and logs
     * neither the expression nor the values.
     */
    public FhirPathEvaluation evaluate(FhirPathRequest request)
            throws FileUnreadableError, DataInvalidError, DefinitionMissingError, FhirPathError {
        log.info("Start FHIRPath evaluation");
        String data = InputFiles.readData(request.data());
        String fml = request.source() == null ? null : InputFiles.readFml(request.source());
        try (EngineSession session = engine.open()) {
            return session.evaluateFhirPath(request, data, fml);
        }
    }
}
