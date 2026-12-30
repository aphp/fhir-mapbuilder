package fr.aphp.mapbuilder.engine;

import java.util.Objects;
import java.util.regex.Pattern;
import org.hl7.fhir.services.fhirpath.FHIRLexer;

/** The text of the engine's lexer errors, for the FML and for a FHIRPath expression. */
public final class LexerErrors {

    private static final Pattern POSITION_PREFIX = Pattern.compile("^Error @\\d+, \\d+: ");

    private LexerErrors() {}

    /** The message without the "Error @line, column: " it starts with, which the position already says. */
    public static String withoutPosition(FHIRLexer.FHIRLexerException error) {
        return POSITION_PREFIX
                .matcher(Objects.requireNonNullElse(error.getMessage(), "Syntax error."))
                .replaceFirst("");
    }
}
