package fr.aphp.mapbuilder.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.core.RunResult;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.engine.EngineFactory;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.engine.TransformLimits;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * The limits of a transformation (#378), on real, offline R4 engines. The engine has no error of its own for a limit:
 * its text is recognised, so these tests fail when a new engine words it otherwise.
 */
class TransformLimitsIntegrationTest {

    private static final String BUNDLE_MAP = """
            map "http://aphp.fr/fhir/StructureMap/limits" = "limits"

            uses "http://hl7.org/fhir/StructureDefinition/Bundle" alias BundleSrc as source
            uses "http://hl7.org/fhir/StructureDefinition/Bundle" alias BundleTgt as target

            group main(source src : BundleSrc, target tgt : BundleTgt) {
              %s
            }
            """;
    private static final String COPY_ENTRIES =
            "src.entry as e -> tgt.entry as t then { e.fullUrl as u -> t.fullUrl = u" + " \"url\"; } \"entry\";";
    private static final String CALL_ITSELF = "src -> tgt then main(src, tgt) \"again\";";

    @TempDir
    Path tmp;

    @Test
    void withoutLimits_theEngineKeepsItsOwn_andAnotherFailureNamesNoProperty() throws Exception {
        MatchboxEngine engine =
                EngineFactory.r4(TransformLimits.parse(null, null)).newEngine();

        assertThat(engine.getTransformMaxRules()).isEqualTo(MatchboxEngine.DEFAULT_TRANSFORM_MAX_RULES);
        assertThat(engine.getTransformMaxExecutionMillis())
                .isEqualTo(MatchboxEngine.DEFAULT_TRANSFORM_MAX_EXECUTION_MILLIS);
        // The engine's own protection against endless calls: no property changes it
        assertThat(failure(engine, CALL_ITSELF, 1))
                .hasMessageContaining("too deeply")
                .hasMessageNotContaining("mapbuilder.transform");
    }

    @Test
    void aTransformationOverTheTimeLimit_failsWithTheEnginesText_andTheNameOfTheProperty() throws Exception {
        MatchboxEngine engine =
                EngineFactory.r4(TransformLimits.parse(null, "1")).newEngine();

        assertThat(failure(engine, COPY_ENTRIES, 5000))
                .hasMessage("The transform didn't finish within 0.001 seconds."
                        + " The mapbuilder.transform.max-millis property of the validation server sets this limit.");
    }

    @Test
    void zero_removesBothLimits() throws Exception {
        MatchboxEngine engine =
                EngineFactory.r4(TransformLimits.parse("0", "0")).newEngine();

        assertThat(engine.getTransformMaxRules()).isZero();
        assertThat(engine.getTransformMaxExecutionMillis()).isZero();
        assertThat(run(engine, COPY_ENTRIES, 100).transformationResult()).contains("http://example.org/99");
    }

    private TransformationError failure(MatchboxEngine engine, String rule, int entries) {
        TransformationError error = catchThrowableOfType(TransformationError.class, () -> run(engine, rule, entries));
        assertThat(error).isNotNull();
        return error;
    }

    private RunResult run(MatchboxEngine engine, String rule, int entries) throws Exception {
        Path map = Files.writeString(tmp.resolve("map.fml"), BUNDLE_MAP.formatted(rule));
        Path data = Files.writeString(
                tmp.resolve("data.json"),
                IntStream.range(0, entries)
                        .mapToObj("{\"fullUrl\":\"http://example.org/%d\"}"::formatted)
                        .collect(Collectors.joining(
                                ",", "{\"resourceType\":\"Bundle\",\"type\":\"collection\",\"entry\":[", "]}")));
        return new MatchBoxService(new EngineHolder(() -> engine, TestPackages.noSource()))
                .run(map.toString(), data.toString(), tmp.resolve("out").toString());
    }
}
