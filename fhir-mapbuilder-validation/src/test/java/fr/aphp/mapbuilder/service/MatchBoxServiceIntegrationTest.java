package fr.aphp.mapbuilder.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import com.jayway.jsonpath.JsonPath;
import fr.aphp.mapbuilder.core.FileUtils;
import fr.aphp.mapbuilder.core.RunResult;
import fr.aphp.mapbuilder.core.model.FileUnreadableError;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Stream;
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
    void run_returnsTheResultAndTheQualityReportItWrote(@TempDir Path out) throws Exception {
        RunResult run = service.run(fml, inputJson, out.toString());

        assertThat(run.structureMap().getUrl()).isEqualTo(MAP_URL);
        assertThat((String) JsonPath.read(run.transformationResult(), "$.gender"))
                .isEqualTo("female");
        assertThat(run.resultFile()).hasContent(run.transformationResult());
        assertThat(run.paramsLogFile().getFileName().toString())
                .matches("\\d{4}_\\d{2}_\\d{2}_\\d{2}_\\d{2}_\\d{2}_params\\.log");
        assertThat(Files.readString(run.paramsLogFile())).startsWith("FML : ").contains("DATA : ");
        // The quality report file is written when the validator has something to say, and holds what the run returns
        run.qualityReportFile()
                .ifPresent(qa -> assertThat(qa).hasContent(FileUtils.serializeListObject(run.qualityReport())));
        try (var files = Files.list(out)) {
            assertThat(files.toList())
                    .containsExactlyInAnyOrderElementsOf(Stream.concat(
                                    Stream.of(run.paramsLogFile(), run.resultFile(), run.resultReportFile()),
                                    run.qualityReportFile().stream())
                            .toList());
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
        assertThat(registeredMaps(MAP_URL)).isEqualTo(1);
    }

    @Test
    void run_appliesTheMapAndWritesTheResult(@TempDir Path out) throws Exception {
        String result =
                Files.readString(service.run(fml, inputJson, out.toString()).resultFile());

        assertThat((String) JsonPath.read(result, "$.resourceType")).isEqualTo("Patient");
        assertThat((String) JsonPath.read(result, "$.id")).isEqualTo("pat1");
        assertThat((String) JsonPath.read(result, "$.gender")).isEqualTo("female");
        assertThat((Boolean) JsonPath.read(result, "$.active")).isTrue();
        assertThat((String) JsonPath.read(result, "$.birthDate")).isEqualTo("1985-03-12");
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
    void run_reportsTheFmlSyntaxErrorWithItsPosition_andKeepsTheParserExceptionForTheLog(@TempDir Path out) {
        assertThatThrownBy(() -> service.run(brokenFml, inputJson, out.toString()))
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
            // The last character the lexer read: the line feed after the closing "}"
            assertThat(error.getLine()).isEqualTo(11);
            assertThat(error.getColumn()).isEqualTo(2);
        });
    }

    @Test
    void parse_placesAnErrorAfterABlockCommentAtTheEndOfItsToken() throws Exception {
        // HAPI core 7.0.8 (matchbox-engine 5.0.0) counted each character of a /* */ comment twice, which put every
        // later error on the line too far right: column 31 here. Core 7.0.10 (matchbox-engine 5.0.1) fixed it.
        String commented =
                writeMap("commented.map", tinyMapWithLf().replaceFirst("src[.]id as s", "/* note */ src.id ss s"));

        assertThatThrownBy(() -> service.parse(commented)).isInstanceOfSatisfying(ParsingError.class, error -> {
            assertThat(error.getDetail()).isEqualTo("Found \"ss\" expecting \";\"");
            // "  /* note */ src.id ss s": "ss" spans columns 21-22, and the column ends the token (ADR 0008)
            assertThat(error.getLine()).isEqualTo(7);
            assertThat(error.getColumn()).isEqualTo(23);
        });
    }

    @Test
    void run_reportsAnUnreadableSource(@TempDir Path out) {
        assertThatThrownBy(() -> service.run(outDir.resolve("nope.map").toString(), inputJson, out.toString()))
                .isInstanceOf(FileUnreadableError.class);
    }

    @Test
    void run_reportsTheEngineFailure_withItsMessageAndCause(@TempDir Path out) throws Exception {
        String badData = copyResource("integration/input-not-json.json", "input-not-json.json");

        assertThatThrownBy(() -> service.run(fml, badData, out.toString()))
                .isInstanceOf(TransformationError.class)
                .hasMessage(
                        "Error parsing JSON source: One or more parenthesis were not closed: [{] at Line 2 (path=[/id])")
                .hasCauseInstanceOf(IOException.class);
    }

    @Test
    void run_reportsAnUnreadableDataFile_withoutEchoingTheExceptionText(@TempDir Path out) {
        assertThatThrownBy(() -> service.run(fml, outDir.resolve("nope.json").toString(), out.toString()))
                .isInstanceOf(FileUnreadableError.class)
                .hasMessage("The data file could not be read. See the validation server logs.")
                .hasCauseInstanceOf(java.nio.file.NoSuchFileException.class);
    }
}
