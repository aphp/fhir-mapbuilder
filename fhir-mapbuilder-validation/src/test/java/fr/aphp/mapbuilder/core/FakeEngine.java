package fr.aphp.mapbuilder.core;

import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.core.model.ValidationError;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.utilities.validation.ValidationMessage;

/** An engine in memory: it finds nothing to say, and its transformation gives the data back, unless a test says so. */
class FakeEngine implements Engine {

    static final String MAP_URL = "http://example.org/map";

    interface Validator {
        List<ValidationMessage> validate(String json) throws ValidationError;
    }

    interface Transformer {
        String transform(String data) throws TransformationError, DefinitionMissingError;
    }

    /** What was asked of the engine, in order. */
    final List<String> events = Collections.synchronizedList(new ArrayList<>());

    Validator onMap = map -> List.of();
    Validator onResult = result -> List.of();
    Transformer transformer = data -> data;
    FhirPathEvaluation evaluation = new FhirPathEvaluation(List.of(), Map.of(), null);

    @Override
    public EngineSession open() {
        events.add("open");
        return new EngineSession() {
            @Override
            public StructureMap parse(String fml) {
                events.add("parse " + fml);
                return new StructureMap().setUrl(MAP_URL);
            }

            @Override
            public List<ValidationMessage> validate(String json) throws ValidationError {
                boolean map = json.contains(MAP_URL);
                events.add(map ? "validate the map" : "validate the result");
                return (map ? onMap : onResult).validate(json);
            }

            @Override
            public String transform(String data, StructureMap map) throws TransformationError, DefinitionMissingError {
                events.add("transform with " + map.getUrl());
                return transformer.transform(data);
            }

            @Override
            public FhirPathEvaluation evaluateFhirPath(FhirPathRequest request, String dataText, String fmlText) {
                events.add("evaluate " + request.expression() + " on " + dataText + " with " + fmlText);
                return evaluation;
            }

            @Override
            public void close() {
                events.add("close");
            }
        };
    }

    @Override
    public PackageLoad loadPackage(String packagePath) {
        throw new UnsupportedOperationException("A run loads no package");
    }
}
