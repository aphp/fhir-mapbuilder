package fr.aphp.mapbuilder.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.jayway.jsonpath.JsonPath;
import fr.aphp.mapbuilder.engine.EngineFactory;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.model.PackageUnloadableError;
import fr.aphp.mapbuilder.packages.CachePackageSource;
import fr.aphp.mapbuilder.packages.MissingPackage;
import fr.aphp.mapbuilder.packages.PackageId;
import fr.aphp.mapbuilder.packages.PackageLoad;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.utilities.npm.FilesystemPackageCacheManager;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.io.TempDir;

/**
 * The dependencies of the loaded package reach the engine, from the package cache (ADR 0009).
 *
 * <p>The IG depends on a package that only the cache holds. It carries a ConceptMap and a StructureDefinition (a
 * logical model): {@code translate()} can only map the gender with that ConceptMap, and the transformation can only
 * build its target with that StructureDefinition. Like {@link MatchBoxServiceTerminologyIntegrationTest}, run it on
 * Windows too: a dependency's terminology must go through matchbox's {@code LazyTerminologyLoader} (#276). No package
 * server is configured, so nothing goes to the network.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class MatchBoxServicePackageDependenciesIntegrationTest {

    @TempDir
    static Path workDir;

    private MatchBoxService service;
    private PackageLoad load;
    private String inputJson;

    @BeforeAll
    void setUp() throws Exception {
        Path cache = Files.createDirectories(workDir.resolve("cache"));
        FilesystemPackageCacheManager pcm = new FilesystemPackageCacheManager.Builder()
                .withCacheFolder(cache.toString())
                .withPackageServers(List.of())
                .build();
        byte[] dependency = TestPackages.tgzOfResources(
                "integration/dependency-package/",
                "package.json",
                ".index.json",
                "ConceptMap-gender.json",
                "StructureDefinition-GenderRow.json");
        pcm.addPackageToCache("aphp.test.dependency", "0.1.0", new ByteArrayInputStream(dependency), "test");

        Path ig = workDir.resolve("package.tgz");
        Files.write(
                ig,
                TestPackages.tgz(Map.of(
                        "package.json",
                        TestPackages.manifest(
                                "aphp.test.ig",
                                "0.2.0",
                                "hl7.fhir.r4.core",
                                "4.0.1",
                                "aphp.test.dependency",
                                "0.1.0",
                                "aphp.test.absent",
                                "1.0.0"),
                        ".index.json",
                        "{\"index-version\": 2, \"files\": []}")));
        inputJson = copyResource("integration/input.json", workDir.resolve("input.json"));

        service = new MatchBoxService(new EngineHolder(EngineFactory.r4(), new CachePackageSource(pcm)));
        load = service.resetAndLoadEngine(ig.toString());
    }

    @Test
    void resetAndLoadEngine_reportsTheIgAndTheDependenciesItLoaded() {
        assertThat(load.loaded())
                .containsExactly(
                        new PackageId("aphp.test.ig", "0.2.0"), new PackageId("aphp.test.dependency", "0.1.0"));
    }

    @Test
    void resetAndLoadEngine_reportsTheDependencyItCouldNotFind() {
        assertThat(load.missing()).containsExactly(MissingPackage.notFound(new PackageId("aphp.test.absent", "1.0.0")));
    }

    @Test
    void transform_translatesWithAConceptMapOfADependency() throws Exception {
        String result = transform("integration/translate.map", "translate");

        // the ConceptMap maps female -> male: only a resolved ConceptMap gives "male"
        assertThat((String) JsonPath.read(result, "$.gender")).isEqualTo("male");
    }

    @Test
    void transform_buildsALogicalModelOfADependency() throws Exception {
        String result = transform("integration/translate-to-logical.map", "logical");

        // GenderRow is only defined in the dependency: without it, the engine has no target type to build
        assertThat((String) JsonPath.read(result, "$.patientId")).isEqualTo("pat1");
        assertThat((String) JsonPath.read(result, "$.gender")).isEqualTo("male");
    }

    @Test
    void resetAndLoadEngine_fails_whenTheIgPackageCannotBeRead() {
        MatchBoxService other = new MatchBoxService(new EngineHolder(EngineFactory.r4(), TestPackages.noSource()));

        assertThatThrownBy(() ->
                        other.resetAndLoadEngine(workDir.resolve("absent.tgz").toString()))
                .isInstanceOf(PackageUnloadableError.class)
                .hasMessageNotContaining(workDir.toString());
    }

    private String transform(String map, String name) throws Exception {
        Path out = Files.createDirectories(workDir.resolve(name));
        String fml = copyResource(map, workDir.resolve(name + ".map"));
        service.setPaths(out.toString());
        StructureMap sm = service.compile(fml);

        service.transform(sm, inputJson, out.toString());

        try (var files = Files.walk(out)) {
            return Files.readString(files.filter(p -> p.toString().endsWith("_result.json"))
                    .findFirst()
                    .orElseThrow());
        }
    }

    private String copyResource(String classpath, Path dest) throws IOException {
        try (InputStream in = getClass().getClassLoader().getResourceAsStream(classpath)) {
            assertThat(in).as(classpath).isNotNull();
            Files.write(dest, in.readAllBytes());
        }
        return dest.toString();
    }
}
