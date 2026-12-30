package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.core.FhirPathEvaluation;
import fr.aphp.mapbuilder.core.FhirPathRequest;
import fr.aphp.mapbuilder.core.model.DataInvalidError;
import fr.aphp.mapbuilder.core.model.FhirPathError;
import fr.aphp.mapbuilder.core.model.UnboundVariable;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Supplier;
import org.hl7.fhir.model.Base;
import org.hl7.fhir.model.utilities.formats.FhirFormat;
import org.hl7.fhir.services.elementmodel.Element;
import org.hl7.fhir.services.elementmodel.Manager;
import org.hl7.fhir.services.fhirpath.ExpressionNode;
import org.hl7.fhir.services.fhirpath.FHIRLexer;
import org.hl7.fhir.services.fhirpath.FHIRPathEngine;
import org.hl7.fhir.services.validation.ValidatorSession;
import org.hl7.fhir.validation.ValidationFrame;
import org.hl7.fhir.validation.instance.utils.ValidationContext;

/**
 * Evaluates a FHIRPath expression with the validator's own FHIRPath engine, for {@code resolve()} and
 * {@code conformsTo()}. {@code MatchboxEngine.evaluateFhirPath} does the same but answers one string, which mixes up an
 * empty collection and an empty string, or one item and several (#376).
 *
 * <p>To check again at each upgrade of matchbox-engine: the preparation of the input and of the validation context copies
 * what {@code evaluateFhirPath} does (5.0.4).
 */
final class FhirPathEvaluator {

    private FhirPathEvaluator() {}

    /** The input resource of an evaluation. */
    static Element parseData(MatchboxEngine engine, String data) throws DataInvalidError {
        Element input;
        try {
            input = Manager.parseSingle(
                    engine.getContext(),
                    new ByteArrayInputStream(data.getBytes(StandardCharsets.UTF_8)),
                    FhirFormat.JSON);
        } catch (IOException | RuntimeException exception) {
            throw new DataInvalidError(
                    Objects.requireNonNullElse(exception.getMessage(), "The data file could not be parsed."),
                    exception);
        }
        if (input == null) {
            throw new DataInvalidError("The data file holds no resource.", null);
        }
        setParents(input, null);
        return input;
    }

    /**
     * What the expression gives on the input resource.
     *
     * @param fml the map the expression comes from, or {@code null}: the variables without a value are inferred from it
     */
    static FhirPathEvaluation evaluate(MatchboxEngine engine, Element input, FhirPathRequest request, String fml)
            throws FhirPathError, IOException {
        FHIRPathEngine fhirPath = engine.getValidator(null).getFHIRPathEngine();
        ExpressionNode expression = refusable(() -> fhirPath.parse(request.expression()));

        MapVariables map = null;
        String mapNotUsed = null;
        if (fml != null) {
            try {
                map = MapVariables.read(engine, fml, request.group());
            } catch (MapNotUsedException reason) {
                mapNotUsed = reason.getMessage();
            }
        }
        FhirPathVariables variables =
                new FhirPathVariables(VariableUses.of(expression, map == null ? Set.of() : map.names()));
        for (Map.Entry<String, FhirPathRequest.Variable> given :
                request.variables().entrySet()) {
            variables.bind(given.getKey(), given.getValue(), input);
        }
        if (map != null && !variables.missing().isEmpty()) {
            try {
                map.follow(expression, input);
            } catch (MapNotUsedException reason) {
                mapNotUsed = reason.getMessage();
                map = null;
            }
        }
        infer(variables, map, mapNotUsed);

        ValidationContext context = new ValidationContext(
                new ValidationFrame(engine.getValidatorSettings(), new ValidatorSession(), new ArrayList<>()), input);
        Map<String, List<Base>> values = variables.rewriteForEngine();
        List<Base> items = refusable(() -> fhirPath.evaluate(context, input, input, input, expression, values));
        return FhirPathValues.of(items, variables.used(), mapNotUsed, engine.getContext());
    }

    // A variable with one candidate has its value; the others are the caller's to give
    private static void infer(FhirPathVariables variables, MapVariables map, String mapNotUsed) throws FhirPathError {
        List<UnboundVariable> unbound = new ArrayList<>();
        for (String name : variables.missing()) {
            if (map == null) {
                unbound.add(UnboundVariable.withoutMap(name));
                continue;
            }
            List<FhirPathVariables.Bound> candidates = map.candidates(name);
            if (candidates.size() == 1) {
                variables.bind(name, candidates.get(0));
            } else {
                unbound.add(map.unbound(name));
            }
        }
        if (!unbound.isEmpty()) {
            boolean unexplained =
                    unbound.stream().anyMatch(variable -> variable.candidates().isEmpty());
            throw new FhirPathError(unbound, map != null && unexplained ? map.suggestion() : null, mapNotUsed);
        }
    }

    private static <T> T refusable(Supplier<T> operation) throws FhirPathError {
        try {
            return operation.get();
        } catch (FHIRLexer.FHIRLexerException refused) {
            throw syntaxError(refused);
        } catch (RuntimeException refused) {
            // Not only a FHIRException: the engine's functions also throw bare runtime exceptions on some arguments
            throw new FhirPathError(
                    Objects.requireNonNullElse(refused.getMessage(), "The engine could not evaluate the expression."),
                    refused);
        }
    }

    private static FhirPathError syntaxError(FHIRLexer.FHIRLexerException refused) {
        String detail = LexerErrors.withoutPosition(refused);
        return refused.getLocation() == null
                ? new FhirPathError(detail, refused)
                : new FhirPathError(
                        detail,
                        refused.getLocation().getLine(),
                        refused.getLocation().getColumn(),
                        refused);
    }

    // resolve() looks for its target through the parents, which the parser does not set
    private static void setParents(Element element, Element parent) {
        element.setParentForValidator(parent);
        for (Element child : element.getChildList()) {
            setParents(child, element);
        }
    }
}
