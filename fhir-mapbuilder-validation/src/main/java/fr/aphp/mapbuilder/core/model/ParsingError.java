package fr.aphp.mapbuilder.core.model;

/**
 * The FML parser rejected the map: a domain error, shown to the user (ADR 0008).
 *
 * <p>{@code detail} is the parser's own text. {@code line} and {@code column} are 1-based and
 * mark the end of the offending token; both are {@code null} when the parser gives no position.
 */
public class ParsingError extends Exception {
    private final String detail;
    private final Integer line;
    private final Integer column;

    public ParsingError(String message, String detail, Integer line, Integer column, Throwable cause) {
        super(message, cause);
        this.detail = detail;
        this.line = line;
        this.column = column;
    }

    public String getDetail() {
        return detail;
    }

    public Integer getLine() {
        return line;
    }

    public Integer getColumn() {
        return column;
    }
}
