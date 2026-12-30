package fr.aphp.mapbuilder.core;

import java.util.Optional;
import java.util.stream.Stream;

/** The FHIR primitive types the text of a variable can be converted to (#376). */
public enum VariableType {
    STRING("string"),
    INTEGER("integer"),
    DECIMAL("decimal"),
    BOOLEAN("boolean"),
    DATE("date"),
    DATE_TIME("dateTime"),
    TIME("time"),
    CODE("code");

    private final String code;

    VariableType(String code) {
        this.code = code;
    }

    /** The name of the type in FHIR. */
    public String code() {
        return code;
    }

    /** The type of this name in FHIR, if a variable can have it. */
    public static Optional<VariableType> of(String code) {
        return Stream.of(values()).filter(type -> type.code.equals(code)).findFirst();
    }
}
