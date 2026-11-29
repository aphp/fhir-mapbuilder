package fr.aphp.mapbuilder.controller;

import fr.aphp.mapbuilder.model.FileUnreadableError;
import fr.aphp.mapbuilder.model.PackageUnloadableError;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import java.net.URI;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * Turns the failures of {@link MatchBoxController} into {@code application/problem+json} (RFC 9457,
 * ADR 0008): a {@code type} the extension can switch on, and the position of an FML syntax error.
 */
@RestControllerAdvice(assignableTypes = MatchBoxController.class)
public class ValidationServerProblems extends ResponseEntityExceptionHandler {
    static final String TYPE_PREFIX = "urn:fhir-mapbuilder:problem:";

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(ValidationServerProblems.class);

    @ExceptionHandler(ParsingError.class)
    public ProblemDetail fmlSyntax(ParsingError error) {
        log.error("Parsing error", error);
        ProblemDetail problem =
                problem(HttpStatus.UNPROCESSABLE_ENTITY, "fml-syntax", "FML syntax error", error.getDetail());
        if (error.getLine() != null && error.getColumn() != null) {
            problem.setProperty("line", error.getLine());
            problem.setProperty("column", error.getColumn());
        }
        return problem;
    }

    @ExceptionHandler(TransformationError.class)
    public ProblemDetail transformation(TransformationError error) {
        log.error("Transformation error", error);
        return problem(HttpStatus.UNPROCESSABLE_ENTITY, "transformation", "Transformation error", error.getMessage());
    }

    // Not a domain error (ADR 0004): the message is generic, the cause (which may name the path) goes to the log
    @ExceptionHandler(FileUnreadableError.class)
    public ProblemDetail fileUnreadable(FileUnreadableError error) {
        log.error("Unreadable input file", error);
        return problem(
                HttpStatus.INTERNAL_SERVER_ERROR, "file-unreadable", "Input file unreadable", error.getMessage());
    }

    // Not a domain error either (ADR 0004, ADR 0009): only the IG package itself fails a load, never a dependency
    @ExceptionHandler(PackageUnloadableError.class)
    public ProblemDetail packageUnloadable(PackageUnloadableError error) {
        log.error("Unloadable IG package", error);
        return problem(
                HttpStatus.INTERNAL_SERVER_ERROR, "package-unloadable", "IG package unloadable", error.getMessage());
    }

    // Anything else is a failure of the server, never of the map: a generic message, the detail for the log. Spring's
    // own errors (a missing parameter, a type mismatch...) are answered by ResponseEntityExceptionHandler first, with
    // their status and headers, because Spring picks the most specific handler.
    @ExceptionHandler(Exception.class)
    public ResponseEntity<Object> internal(Exception error) {
        log.error("Unexpected error", error);
        return ResponseEntity.internalServerError()
                .body(problem(
                        HttpStatus.INTERNAL_SERVER_ERROR,
                        "internal",
                        "Internal error",
                        "Unexpected error. See the validation server logs."));
    }

    private static ProblemDetail problem(HttpStatus status, String type, String title, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setType(URI.create(TYPE_PREFIX + type));
        problem.setTitle(title);
        return problem;
    }
}
