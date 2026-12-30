package fr.aphp.mapbuilder.core.model;

import java.io.Serializable;
import java.util.List;

/**
 * A variable of a FHIRPath expression that has no value, with what the map says of it (#382).
 *
 * @param name the name, without its {@code %}
 * @param candidates the values it can have in the data file; several, or none
 * @param reason why there are no candidates; {@code null} when there are some, or when no map was used
 */
public record UnboundVariable(String name, List<Candidate> candidates, Reason reason) implements Serializable {

    public UnboundVariable {
        candidates = List.copyOf(candidates);
    }

    /** A variable no map says anything of. */
    public static UnboundVariable withoutMap(String name) {
        return new UnboundVariable(name, List.of(), null);
    }

    /**
     * A value the variable can have.
     *
     * @param label what a reader recognises it by
     * @param type its FHIR type
     * @param path the path of the element of the data file; {@code null} for a value the map computes
     * @param value the value the map computes, as text; {@code null} for an element
     */
    public record Candidate(String label, String type, String path, String value) implements Serializable {}

    /** Why a variable has no candidates. */
    public enum Reason {
        /** The map makes its value: a created resource, a translated code... */
        PRODUCED_BY_MAP("produced-by-map"),
        /** The data file has no element for it. */
        NO_ELEMENT("no-element"),
        /** The group defines no variable of this name. */
        NOT_IN_GROUP("not-in-group");

        private final String code;

        Reason(String code) {
            this.code = code;
        }

        public String code() {
            return code;
        }
    }
}
