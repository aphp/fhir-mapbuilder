package fr.aphp.mapbuilder.service;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.model.DataInvalidError;
import fr.aphp.mapbuilder.model.FhirPathError;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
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

    /** The items the expression gives on the input resource, as JSON (see {@link FhirPathJson}). */
    static String evaluate(
            MatchboxEngine engine, Element input, String expression, Map<String, FhirPathRequest.Variable> variables)
            throws FhirPathError, IOException {
        FHIRPathEngine fhirPath = engine.getValidator(null).getFHIRPathEngine();
        ValidationContext context = new ValidationContext(
                new ValidationFrame(engine.getValidatorSettings(), new ValidatorSession(), new ArrayList<>()), input);
        List<Base> items;
        try {
            ExpressionNode parsed = fhirPath.parse(expression);
            items = fhirPath.evaluate(context, input, input, input, parsed, FhirPathVariables.bind(parsed, variables));
        } catch (FHIRLexer.FHIRLexerException refused) {
            throw syntaxError(refused);
        } catch (RuntimeException refused) {
            // Not only a FHIRException: the engine's functions also throw bare runtime exceptions on some arguments
            throw new FhirPathError(
                    Objects.requireNonNullElse(refused.getMessage(), "The engine could not evaluate the expression."),
                    refused);
        }
        return FhirPathJson.of(items, engine.getContext());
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
