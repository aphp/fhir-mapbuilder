package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.core.AnswerJson;
import fr.aphp.mapbuilder.core.ValidationServerProblem;
import fr.aphp.mapbuilder.core.model.DataInvalidError;
import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.FhirPathError;
import fr.aphp.mapbuilder.core.model.FileUnreadableError;
import fr.aphp.mapbuilder.core.model.PackageUnloadableError;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * The REST adapter of {@link ValidationServerProblem}: sends the failures of {@link MatchBoxController} as
 * {@code application/problem+json} (RFC 9457, ADR 0008), with a {@code type} the extension can switch on and the
 * position of a syntax error.
 */
@RestControllerAdvice(assignableTypes = MatchBoxController.class)
public class ValidationServerProblems extends ResponseEntityExceptionHandler {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(ValidationServerProblems.class);

    @ExceptionHandler({
        ParsingError.class,
        TransformationError.class,
        DefinitionMissingError.class,
        FileUnreadableError.class,
        FhirPathError.class,
        DataInvalidError.class,
        PackageUnloadableError.class
    })
    public ResponseEntity<Object> domain(Exception error) {
        ValidationServerProblem problem = ValidationServerProblem.of(error);
        problem.logTo(log, error);
        return answer(problem);
    }

    // Anything else is a failure of the server, never of the map: a generic message, the detail for the log. Spring's
    // own errors (a missing parameter, a type mismatch...) are answered by ResponseEntityExceptionHandler first, with
    // their status and headers, because Spring picks the most specific handler.
    @ExceptionHandler(Exception.class)
    public ResponseEntity<Object> internal(Exception error) {
        log.error("Unexpected error", error);
        return answer(ValidationServerProblem.of(error));
    }

    private static ResponseEntity<Object> answer(ValidationServerProblem problem) {
        return ResponseEntity.status(problem.status())
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(AnswerJson.of(problem));
    }
}
