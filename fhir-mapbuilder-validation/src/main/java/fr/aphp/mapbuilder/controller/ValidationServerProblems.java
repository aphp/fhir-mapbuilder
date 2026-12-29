package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.model.DataInvalidError;
import fr.aphp.mapbuilder.model.FhirPathError;
import fr.aphp.mapbuilder.model.FileUnreadableError;
import fr.aphp.mapbuilder.model.PackageUnloadableError;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import fr.aphp.mapbuilder.problems.ValidationServerProblem;
import java.net.URI;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * The REST adapter of {@link ValidationServerProblem}: turns the failures of {@link MatchBoxController} into
 * {@code application/problem+json} (RFC 9457, ADR 0008), with a {@code type} the extension can switch on and the
 * position of a syntax error.
 */
@RestControllerAdvice(assignableTypes = MatchBoxController.class)
public class ValidationServerProblems extends ResponseEntityExceptionHandler {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(ValidationServerProblems.class);

    @ExceptionHandler({
        ParsingError.class,
        TransformationError.class,
        FileUnreadableError.class,
        FhirPathError.class,
        DataInvalidError.class,
        PackageUnloadableError.class
    })
    public ProblemDetail domain(Exception error) {
        ValidationServerProblem problem = ValidationServerProblem.of(error);
        problem.logTo(log, error);
        return problemDetail(problem);
    }

    // Anything else is a failure of the server, never of the map: a generic message, the detail for the log. Spring's
    // own errors (a missing parameter, a type mismatch...) are answered by ResponseEntityExceptionHandler first, with
    // their status and headers, because Spring picks the most specific handler.
    @ExceptionHandler(Exception.class)
    public ResponseEntity<Object> internal(Exception error) {
        log.error("Unexpected error", error);
        return ResponseEntity.internalServerError().body(problemDetail(ValidationServerProblem.of(error)));
    }

    private static ProblemDetail problemDetail(ValidationServerProblem problem) {
        ProblemDetail detail = ProblemDetail.forStatusAndDetail(HttpStatus.valueOf(problem.status()), problem.detail());
        detail.setType(URI.create(problem.typeUri()));
        detail.setTitle(problem.title());
        if (problem.line() != null && problem.column() != null) {
            detail.setProperty("line", problem.line());
            detail.setProperty("column", problem.column());
        }
        if (!problem.unboundVariables().isEmpty()) {
            detail.setProperty("unboundVariables", problem.unboundVariables());
        }
        return detail;
    }
}
