package fr.aphp.mapbuilder.engine;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import fr.aphp.mapbuilder.core.FileUtils;
import fr.aphp.mapbuilder.core.PackageId;
import fr.aphp.mapbuilder.core.RunResult;
import fr.aphp.mapbuilder.core.ValidationRuns;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.zip.GZIPOutputStream;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.io.TempDir;

/**
 * Terminology resources of the loaded packages must reach the engine on every OS (#276).
 *
 * <p>On Windows, matchbox-engine 4.1.x skipped every CodeSystem, ValueSet, NamingSystem and
 * ConceptMap, of the core packages and of the IG packages alike: {@code translate()} could not
 * find the IG's ConceptMap and the StructureMap QA reported the core ValueSets as not found.
 * matchbox-engine fixed it in 5.0.0 ({@code LazyTerminologyLoader}). This test replays the
 * reproduction of the issue through {@link ValidationRuns}; it only fails on Windows, so run it
 * there ({@code mvn verify}) after any change to the matchbox version.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class TerminologyIntegrationTest {

    private static final String PACKAGE_FOLDER = "integration/terminology-package/";
    private static final List<String> PACKAGE_FILES = List.of("package.json", ".index.json", "ConceptMap-gender.json");

    @TempDir
    static Path workDir;

    private ValidationRuns runs;
    private String fml;
    private String inputJson;

    @BeforeAll
    void setUp() throws Exception {
        Path tgz = buildPackage(workDir.resolve("package.tgz"));
        fml = copyResource("integration/translate.map", workDir.resolve("translate.map"));
        inputJson = copyResource("integration/input.json", workDir.resolve("input.json"));

        EngineHolder engine = TestEngines.r4();
        runs = TestEngines.runs(engine);
        assertThat(engine.loadPackage(tgz.toString()).loaded())
                .containsExactly(new PackageId("aphp.test.terminology", "0.1.0"));
    }

    @Test
    void run_translatesWithAConceptMapOfTheLoadedPackage() throws Exception {
        Path out = Files.createDirectories(workDir.resolve("transform"));

        String result = runs.run(fml, inputJson, out.toString()).transformationResult();

        assertThat((String) JsonPath.read(result, "$.id")).isEqualTo("pat1");
        // the ConceptMap maps female -> male: only a resolved ConceptMap gives "male"
        assertThat((String) JsonPath.read(result, "$.gender")).isEqualTo("male");
    }

    @Test
    void run_validatesWithTheCoreValueSets() throws Exception {
        Path out = Files.createDirectories(workDir.resolve("validate"));

        RunResult run = runs.run(fml, inputJson, out.toString());

        assertThat(FileUtils.serializeListObject(run.qualityReport()))
                .doesNotContainPattern("ValueSet 'http://hl7.org/fhir/ValueSet/[^']*' not found");
    }

    /** Builds an IG package as the IG Publisher does: a {@code package/} folder with its index. */
    private Path buildPackage(Path tgz) throws IOException {
        try (OutputStream file = Files.newOutputStream(tgz);
                GZIPOutputStream gzip = new GZIPOutputStream(file);
                TarArchiveOutputStream tar = new TarArchiveOutputStream(gzip)) {
            for (String name : PACKAGE_FILES) {
                byte[] content = readResource(PACKAGE_FOLDER + name);
                TarArchiveEntry entry = new TarArchiveEntry("package/" + name);
                entry.setSize(content.length);
                tar.putArchiveEntry(entry);
                tar.write(content);
                tar.closeArchiveEntry();
            }
        }
        return tgz;
    }

    private byte[] readResource(String classpath) throws IOException {
        try (InputStream in = getClass().getClassLoader().getResourceAsStream(classpath)) {
            assertThat(in).as(classpath).isNotNull();
            return in.readAllBytes();
        }
    }

    private String copyResource(String classpath, Path dest) throws IOException {
        Files.write(dest, readResource(classpath));
        return dest.toString();
    }
}
