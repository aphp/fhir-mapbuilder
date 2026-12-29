package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import java.util.Optional;
import java.util.OptionalLong;

/**
 * The limits of a transformation that the operator of the validation server chose (#378), 0 for no limit. An absent one
 * leaves the engine its own.
 */
public record TransformLimits(OptionalLong maxRules, OptionalLong maxMillis) {

    public static final String MAX_RULES = "mapbuilder.transform.max-rules";
    public static final String MAX_MILLIS = "mapbuilder.transform.max-millis";

    /** The engine's own limits. */
    public static final TransformLimits ENGINE_DEFAULTS =
            new TransformLimits(OptionalLong.empty(), OptionalLong.empty());

    /**
     * The limits from the values of the two properties, null when a property is not set.
     *
     * @throws IllegalArgumentException when a value is not a whole number, 0 or more; it names the property
     */
    public static TransformLimits parse(String maxRules, String maxMillis) {
        return new TransformLimits(limit(MAX_RULES, maxRules), limit(MAX_MILLIS, maxMillis));
    }

    void applyTo(MatchboxEngine engine) {
        maxRules.ifPresent(engine::setTransformMaxRules);
        maxMillis.ifPresent(engine::setTransformMaxExecutionMillis);
    }

    /**
     * The property that sets the limit an engine failure is about, if it is about one. The engine has neither a type nor
     * a code for these failures, so its text is recognised: use it to help the user, never to choose a problem type.
     */
    public static Optional<String> propertyBehind(String engineMessage) {
        if (engineMessage.contains("The transform ran more than")) {
            return Optional.of(MAX_RULES);
        }
        if (engineMessage.contains("The transform didn't finish within")) {
            return Optional.of(MAX_MILLIS);
        }
        return Optional.empty();
    }

    private static OptionalLong limit(String property, String value) {
        if (value == null) {
            return OptionalLong.empty();
        }
        try {
            long limit = Long.parseLong(value.trim());
            if (limit >= 0) {
                return OptionalLong.of(limit);
            }
        } catch (NumberFormatException notANumber) {
            // Refused below, like a negative number
        }
        throw new IllegalArgumentException(
                property + " must be a whole number, 0 or more (0 for no limit), not \"" + value + "\"");
    }
}
