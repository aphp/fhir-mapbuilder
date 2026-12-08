package fr.aphp.mapbuilder.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import com.jayway.jsonpath.JsonPath;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.model.FileUnreadableError;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.hl7.fhir.r4.model.StructureMap;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.io.TempDir;

/**
 * Exercise {@link MatchBoxService} against a real, offline R4 Matchbox engine.
 *
 * <p>The {@code matchbox-engine} jar bundles {@code hl7.fhir.r4.core}, so {@code getEngineR4()}
 * needs no network. One engine is built for the whole class ({@code PER_CLASS}).
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class MatchBoxServiceIntegrationTest {

    private static final String MAP_URL = "http://aphp.fr/fhir/StructureMap/tiny";

    private MatchboxEngine engine;
    private MatchBoxService service;

    @TempDir
    static Path outDir;

    private String fml;
    private String brokenFml;
    private String inputJson;

    @BeforeAll
    void setUp() throws Exception {
        engine = new MatchboxEngine.MatchboxEngineBuilder().getEngineR4();
        service = new MatchBoxService(new EngineHolder(() -> engine, TestPackages.noSource()));
        fml = copyResource("integration/tiny.map", "tiny.map");
        // tiny.map with the "->" of the rule on line 7 removed
        brokenFml = copyResource("integration/broken-syntax.map", "broken-syntax.map");
        inputJson = copyResource("integration/input.json", "input.json");
        service.setPaths(outDir.toString());
    }

    private String copyResource(String classpath, String name) throws IOException {
        Path dest = outDir.resolve(name);
        try (InputStream in = getClass().getClassLoader().getResourceAsStream(classpath)) {
            assertThat(in).as(classpath).isNotNull();
            Files.write(dest, in.readAllBytes());
        }
        return dest.toString();
    }

    // tiny.map checks out with CRLF on Windows and LF elsewhere; the lexer's position at the end of the file depends on
    // it, so a test that pins that position works on LF text
    private String tinyMapWithLf() throws IOException {
        return Files.readString(Path.of(fml)).replace("\r\n", "\n");
    }

    private String writeMap(String name, String content) throws IOException {
        Path dest = outDir.resolve(name);
        Files.writeString(dest, content);
        return dest.toString();
    }

    @Test
    void compile_parsesFmlIntoAStructureMap() throws Exception {
        StructureMap sm = service.compile(fml);

        assertThat(sm).isNotNull();
        assertThat(sm.getUrl()).isEqualTo(MAP_URL);
        try (var files = Files.list(outDir)) {
            assertThat(files.anyMatch(p -> p.toString().endsWith("_params.log")))
                    .isTrue();
        }
    }

    @Test
    void twoConcurrentParsesOfTheSameMap_bothSucceed_andLeaveOneRegisteredMap() throws Exception {
        ExecutorService threads = Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 20; round++) {
                CyclicBarrier start = new CyclicBarrier(2);
                Callable<StructureMap> parse = () -> {
                    start.await();
                    return service.parse(fml);
                };
                Future<StructureMap> first = threads.submit(parse);
                Future<StructureMap> second = threads.submit(parse);

                assertThat(first.get(30, TimeUnit.SECONDS).getUrl()).isEqualTo(MAP_URL);
                assertThat(second.get(30, TimeUnit.SECONDS).getUrl()).isEqualTo(MAP_URL);
                assertThat(registeredMaps(MAP_URL)).isEqualTo(1);
            }
        } finally {
            threads.shutdownNow();
        }
    }

    private long registeredMaps(String url) {
        return engine.getContext().fetchResourcesByType(org.hl7.fhir.model.fml.StructureMap.class).stream()
                .filter(map -> url.equals(map.getUrl()))
                .count();
    }

    @Test
    void parse_isIdempotent_whenTheMapIsAlreadyRegistered() throws Exception {
        // first parse registers the canonical resource; the second exercises the drop + re-add branch
        assertThat(service.parse(fml)).isNotNull();
        assertThat(service.parse(fml)).isNotNull();
    }

    @Test
    void validate_runsWithoutThrowing_forACompiledMap() throws Exception {
        StructureMap sm = service.compile(fml);
        service.validate(sm);
    }

    @Test
    void transform_appliesTheMapAndWritesTheResult() throws Exception {
        StructureMap sm = service.compile(fml);
        service.transform(sm, inputJson, outDir.toString());

        Path result;
        try (var files = Files.list(outDir)) {
            result = files.filter(p -> p.toString().endsWith("_result.json"))
                    .findFirst()
                    .orElseThrow();
        }
        String out = Files.readString(result);
        assertThat((String) JsonPath.read(out, "$.resourceType")).isEqualTo("Patient");
        assertThat((String) JsonPath.read(out, "$.id")).isEqualTo("pat1");
        assertThat((String) JsonPath.read(out, "$.gender")).isEqualTo("female");
        assertThat((Boolean) JsonPath.read(out, "$.active")).isTrue();
        assertThat((String) JsonPath.read(out, "$.birthDate")).isEqualTo("1985-03-12");
    }

    @Test
    void parse_reportsAnUnreadableSource_withoutEchoingTheExceptionText() {
        // ADR 0004: only domain errors reach the response; an I/O failure gets a generic message, its detail the log
        assertThatThrownBy(() -> service.parse(outDir.resolve("nope.map").toString()))
                .isInstanceOf(FileUnreadableError.class)
                .hasMessage("The FML file could not be read. See the validation server logs.")
                .hasCauseInstanceOf(java.nio.file.NoSuchFileException.class);
    }

    @Test
    void parse_reportsTheFmlSyntaxErrorWithItsPosition() {
        assertThatThrownBy(() -> service.parse(brokenFml))
                .isInstanceOfSatisfying(ParsingError.class, error -> {
                    // #284: the position and the parser's own text travel apart, for a problem+json response
                    assertThat(error.getDetail()).isEqualTo("Found \"tgt\" expecting \";\"");
                    assertThat(error.getLine()).isEqualTo(7);
                    assertThat(error.getColumn()).isEqualTo(18);
                })
                .hasMessage("Error during parsing process: Error @7, 18: Found \"tgt\" expecting \";\"");
    }

    @Test
    void compile_reportsTheFmlSyntaxErrorWithItsPosition_andKeepsTheParserExceptionForTheLog() {
        assertThatThrownBy(() -> service.compile(brokenFml))
                .isInstanceOfSatisfying(ParsingError.class, error -> {
                    assertThat(error.getDetail()).isEqualTo("Found \"tgt\" expecting \";\"");
                    assertThat(error.getLine()).isEqualTo(7);
                    assertThat(error.getColumn()).isEqualTo(18);
                })
                .hasRootCauseMessage("Error @7, 18: Found \"tgt\" expecting \";\"");
    }

    @Test
    void parse_reportsATruncatedMapAsAnFmlSyntaxError() throws Exception {
        // ADR 0008: matchbox-engine 4.1.21 threw a StringIndexOutOfBoundsException here, so a 500; 5.0 gives a position
        String truncated = writeMap("truncated.map", tinyMapWithLf().replaceFirst("(?s)\\{.*", "{"));

        assertThatThrownBy(() -> service.parse(truncated)).isInstanceOfSatisfying(ParsingError.class, error -> {
            assertThat(error.getDetail()).isEqualTo("premature termination expecting 'endgroup'");
            assertThat(error.getLine()).isEqualTo(6);
            assertThat(error.getColumn()).isEqualTo(63);
        });
    }

    @Test
    void parse_reportsAnUnclosedCommentAsAnFmlSyntaxError() throws Exception {
        // ADR 0008: matchbox-engine 4.1.21 never named the comment, at best the "premature termination" it causes
        String unclosed = writeMap("unclosed-comment.map", tinyMapWithLf().replaceFirst("[{]", "{ /* never closed"));

        assertThatThrownBy(() -> service.parse(unclosed)).isInstanceOfSatisfying(ParsingError.class, error -> {
            assertThat(error.getDetail()).isEqualTo("Unfinished comment");
            assertThat(error.getLine()).isEqualTo(11);
            assertThat(error.getColumn()).isEqualTo(4);
        });
    }

    @Test
    void compile_reportsAnUnreadableSource() {
        assertThatThrownBy(() -> service.compile(outDir.resolve("nope.map").toString()))
                .isInstanceOf(FileUnreadableError.class);
    }

    @Test
    void transform_reportsTheEngineFailure_withItsMessageAndCause() throws Exception {
        StructureMap sm = service.compile(fml);
        String badData = copyResource("integration/input-not-json.json", "input-not-json.json");

        assertThatThrownBy(() -> service.transform(sm, badData, outDir.toString()))
                .isInstanceOf(TransformationError.class)
                .hasMessage(
                        "Error parsing JSON source: One or more parenthesis were not closed: [{] at Line 2 (path=[/id])")
                .hasCauseInstanceOf(IOException.class);
    }

    @Test
    void transform_reportsAnUnreadableDataFile_withoutEchoingTheExceptionText() throws Exception {
        StructureMap sm = service.compile(fml);
        assertThatThrownBy(
                        () -> service.transform(sm, outDir.resolve("nope.json").toString(), outDir.toString()))
                .isInstanceOf(FileUnreadableError.class)
                .hasMessage("The data file could not be read. See the validation server logs.")
                .hasCauseInstanceOf(java.nio.file.NoSuchFileException.class);
    }
}
