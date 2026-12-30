package fr.aphp.mapbuilder.corpus;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Stream;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * The reference corpus: the StructureMaps and inputs of the AP-HP IGs, with the outputs captured on a known engine
 * version, against which a change of engine or platform is checked for wrong results (see
 * {@code reference-corpus/README.md}).
 *
 * <p>Each case goes through the HTTP API, with the API token filter on, as the extension calls it: reset the engine
 * with the case's IG package, parse the map, then validate and transform the data. The cases of one package run in a
 * row on one engine, since a reset takes far longer than a case: a map registered by a case stays visible to the next
 * ones. {@code -Dreference-corpus.case=<id>} runs a case on an engine of its own. The status, the body and the files
 * of the output folder are compared with {@code expected/<case>/}, after the closed list of
 * {@code NORMALISATION.md}. Any difference fails. {@code -Dreference-corpus.update=true} rewrites the expected
 * outputs instead, for review in the pull request.
 *
 * <p>The public dependencies of the IGs come from packages.fhir.org into a cache of their own, which the CI caches.
 * {@code aphp.fhir.fr.edsh} is installed there as {@code #dev} from the copied package, as {@code aphp.fhir.fr.dm}
 * asks for it.
 */
@SpringBootTest(properties = "mapbuilder.api.token=" + ReferenceCorpusTest.TOKEN)
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReferenceCorpusTest {

    static final String TOKEN = "reference-corpus-token";
    private static final String HEADER = "X-MapBuilder-Token";

    private static final Path CORPUS = CorpusPackages.CORPUS;
    private static final Path EXPECTED = CORPUS.resolve("expected");
    private static final Path OUTPUT =
            Path.of("target", "reference-corpus-output").toAbsolutePath().normalize();
    private static final boolean UPDATE = Boolean.getBoolean("reference-corpus.update");
    // One case only, by its id, to work on it: -Dreference-corpus.case=q2fsl
    private static final String CASE_FILTER = System.getProperty("reference-corpus.case", "");

    // The output folder's files start with the time of the request: yyyy_MM_dd_HH_mm_ss_
    private static final String OUTPUT_PREFIX = "^\\d{4}_\\d{2}_\\d{2}_\\d{2}_\\d{2}_\\d{2}_";

    @Autowired
    private MockMvc mockMvc;

    private final CorpusNormalisation normalisation = new CorpusNormalisation(Map.of(
            CORPUS, "<corpus>",
            OUTPUT, "<output>"));

    // The package the engine holds, and the normalised answer of its load
    private Path loadedPackage;
    private String loadAnswer;

    /** An entry of cases.json. {@code knownBug} links to the analysis of a bug the captured outputs record as is. */
    record Case(String id, Path packagePath, Path map, Path data, String knownBug) {
        @Override
        public String toString() {
            return id;
        }
    }

    @DynamicPropertySource
    static void packageCache(DynamicPropertyRegistry registry) {
        registry.add("mapbuilder.packages.cache", CorpusPackages.CACHE::toString);
    }

    @BeforeAll
    void installTheEdshPackageAsDev() throws IOException {
        CorpusPackages.installTheEdshPackageAsDev();
    }

    static Stream<Case> cases() throws IOException {
        JsonNode manifest =
                new ObjectMapper().readTree(CORPUS.resolve("cases.json").toFile());
        List<Case> cases = new ArrayList<>();
        for (JsonNode entry : manifest.path("cases")) {
            cases.add(new Case(
                    entry.path("id").asText(),
                    CORPUS.resolve(manifest.path("packages")
                            .path(entry.path("package").asText())
                            .asText()),
                    CORPUS.resolve(entry.path("map").asText()),
                    CORPUS.resolve(entry.path("data").asText()),
                    entry.path("knownBug").asText(null)));
        }
        // By package, for one reset each; the sort keeps the order of cases.json within a package
        return cases.stream()
                .filter(corpusCase -> CASE_FILTER.isEmpty() || CASE_FILTER.equals(corpusCase.id()))
                .sorted(Comparator.comparing(Case::packagePath));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("cases")
    void corpusCase_givesTheCapturedOutputs(Case corpusCase) throws Exception {
        Map<String, String> actual = run(corpusCase);

        Path expected = EXPECTED.resolve(corpusCase.id());
        if (UPDATE) {
            writeExpected(expected, actual);
        } else {
            compare(corpusCase, actual, readExpected(corpusCase, expected));
        }
    }

    // The three calls the extension makes, then the files they left in the output folder, all normalised
    private Map<String, String> run(Case corpusCase) throws Exception {
        Path output = OUTPUT.resolve(corpusCase.id());
        deleteFolder(output);
        Map<String, String> actual = new TreeMap<>();
        actual.put("reset.json", load(corpusCase.packagePath()));
        actual.put(
                "parse.json",
                call(get("/api/matchbox/parse").param("source", corpusCase.map().toString())));
        actual.put(
                "validate.json",
                call(get("/api/matchbox/validate")
                        .param("source", corpusCase.map().toString())
                        .param("data", corpusCase.data().toString())
                        .param("output", output.toString())));
        if (Files.isDirectory(output)) {
            try (Stream<Path> files = Files.list(output)) {
                for (Path file : files.sorted().toList()) {
                    String name = "output-" + file.getFileName().toString().replaceFirst(OUTPUT_PREFIX, "");
                    actual.put(name, normalisation.outputFile(name, Files.readString(file, StandardCharsets.UTF_8)));
                }
            }
        }
        return actual;
    }

    // Resets the engine only when the package changes: the answer is the same for every case of a package
    private String load(Path packagePath) throws Exception {
        if (!packagePath.equals(loadedPackage)) {
            loadAnswer = call(get("/api/matchbox/resetAndLoadEngine").param("path", packagePath.toString()));
            loadedPackage = packagePath;
        }
        return loadAnswer;
    }

    private static void writeExpected(Path expected, Map<String, String> actual) throws IOException {
        deleteFolder(expected);
        Files.createDirectories(expected);
        for (Map.Entry<String, String> file : actual.entrySet()) {
            Files.writeString(expected.resolve(file.getKey()), file.getValue(), StandardCharsets.UTF_8);
        }
    }

    private static Map<String, String> readExpected(Case corpusCase, Path expected) throws IOException {
        assertThat(expected)
                .as("no expected outputs for case %s: run mvn test -Dreference-corpus.update=true", corpusCase.id())
                .isDirectory();
        Map<String, String> captured = new TreeMap<>();
        try (Stream<Path> files = Files.list(expected)) {
            for (Path file : files.toList()) {
                captured.put(file.getFileName().toString(), Files.readString(file, StandardCharsets.UTF_8));
            }
        }
        return captured;
    }

    private static void compare(Case corpusCase, Map<String, String> actual, Map<String, String> captured) {
        // A known bug's case records the wrong behaviour on purpose: a difference may be the bug being fixed
        String context = corpusCase.knownBug() == null
                ? corpusCase.id()
                : corpusCase.id() + " (known bug, see " + corpusCase.knownBug()
                        + ": if the engine fixed it, accept the difference explicitly by regenerating)";
        SoftAssertions softly = new SoftAssertions();
        softly.assertThat(actual.keySet()).as("%s: output files", context).isEqualTo(captured.keySet());
        for (Map.Entry<String, String> file : actual.entrySet()) {
            softly.assertThat(file.getValue())
                    .as("%s/%s", context, file.getKey())
                    .isEqualTo(captured.get(file.getKey()));
        }
        softly.assertAll();
    }

    private String call(MockHttpServletRequestBuilder request) throws Exception {
        MockHttpServletResponse response =
                mockMvc.perform(request.header(HEADER, TOKEN)).andReturn().getResponse();
        return normalisation.response(
                response.getStatus(), response.getContentType(), response.getContentAsString(StandardCharsets.UTF_8));
    }

    private static void deleteFolder(Path folder) throws IOException {
        if (!Files.exists(folder)) {
            return;
        }
        try (Stream<Path> files = Files.walk(folder)) {
            for (Path file : files.sorted(Comparator.reverseOrder()).toList()) {
                Files.delete(file);
            }
        }
    }
}
