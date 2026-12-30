package fr.aphp.mapbuilder.config;

import static org.assertj.core.api.Assertions.assertThat;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.packages.PackageSource;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

/** The two limits, from the properties of the server to each engine it builds (#378). */
class TransformLimitsConfigTest {

    @Test
    void theLimits_applyToTheFirstEngine_andToTheOneOfAPackageLoad(@TempDir Path tmp) throws Exception {
        Path ig = Files.write(
                tmp.resolve("ig.tgz"),
                TestPackages.tgz(Map.of("package.json", TestPackages.manifest("my.ig", "0.1.0"))));
        new ApplicationContextRunner()
                .withUserConfiguration(MatchboxEngineConfig.class)
                .withBean(PackageSource.class, TestPackages::noSource)
                .withPropertyValues("mapbuilder.transform.max-rules=123", "mapbuilder.transform.max-millis=456")
                .run(context -> {
                    EngineHolder holder = context.getBean(EngineHolder.class);
                    assertLimits(holder);
                    holder.loadPackage(ig.toString());
                    assertLimits(holder);
                });
    }

    private static void assertLimits(EngineHolder holder) {
        assertThat(holder.<Long, RuntimeException>withEngine(MatchboxEngine::getTransformMaxRules))
                .isEqualTo(123);
        assertThat(holder.<Long, RuntimeException>withEngine(MatchboxEngine::getTransformMaxExecutionMillis))
                .isEqualTo(456);
    }

    @ParameterizedTest
    @CsvSource({
        "mapbuilder.transform.max-rules, -1",
        "mapbuilder.transform.max-rules, many",
        "mapbuilder.transform.max-rules, ''",
        "mapbuilder.transform.max-millis, -1",
        "mapbuilder.transform.max-millis, 1.5",
        "mapbuilder.transform.max-millis, 99999999999999999999",
    })
    void anInvalidLimit_stopsTheStartup_andNamesThePropertyAndItsValue(String property, String value) {
        new ApplicationContextRunner()
                .withUserConfiguration(MatchboxEngineConfig.class)
                .withBean(PackageSource.class, TestPackages::noSource)
                .withPropertyValues(property + "=" + value)
                .run(context -> assertThat(context)
                        .hasFailed()
                        .getFailure()
                        .rootCause()
                        .hasMessageContaining(property)
                        .hasMessageContaining("\"" + value + "\""));
    }
}
