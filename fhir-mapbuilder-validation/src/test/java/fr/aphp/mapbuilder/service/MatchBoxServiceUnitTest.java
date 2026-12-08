package fr.aphp.mapbuilder.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import fr.aphp.mapbuilder.model.ValidationError;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.nio.file.Files;
import java.nio.file.Path;
import org.hl7.fhir.exceptions.FHIRException;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.standalone.context.SimpleWorkerContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/**
 * Branch and edge coverage for {@link MatchBoxService} that the real-engine
 * {@link MatchBoxServiceIntegrationTest} does not reach: null guards and the
 * {@code validate} failure path.
 */
@ExtendWith(MockitoExtension.class)
class MatchBoxServiceUnitTest {

    @Mock
    MatchboxEngine engine;

    MatchBoxService service;

    @BeforeEach
    void init() {
        service = new MatchBoxService(new EngineHolder(() -> engine, TestPackages.noSource()));
    }

    @Test
    void setPaths_returnsEarly_whenOutputPathIsNull() {
        assertThatCode(() -> service.setPaths(null)).doesNotThrowAnyException();
    }

    @Test
    void parse_returnsNull_whenSourceIsNull() throws Exception {
        assertThat(service.parse(null)).isNull();
    }

    @Test
    void compile_returnsNull_whenParseYieldsNull() throws Exception {
        // source == null -> parse() returns null -> compile() sees a null StructureMap
        assertThat(service.compile(null)).isNull();
    }

    @Test
    void transform_doesNotReportAnOutputWriteFailure_asATransformationError(@TempDir Path tmp) throws Exception {
        // ADR 0004 / 0008: only the engine's own failure is a domain error; an I/O failure on the output folder is not,
        // and its text (which names the path) must not reach the response as a "transformation" problem.
        Path data = Files.writeString(tmp.resolve("input.json"), "{}");
        service.setPaths(tmp.resolve("out").toString()); // the params file is never created, so appending to it fails

        assertThatThrownBy(() -> service.transform(new StructureMap(), data.toString(), tmp.toString()))
                .isInstanceOf(java.nio.file.NoSuchFileException.class);
    }

    @Test
    void transform_reportsAnEngineError_asATransformationError(@TempDir Path tmp) throws Exception {
        // #296: matchbox-engine refuses some maps with a bare java.lang.Error ("Cannot set property X on Y"). It is
        // the map's error, so it is a "transformation" problem (ADR 0008), and its text goes to the result file.
        Path out = tmp.resolve("out");
        StructureMap sm = compileAMap(tmp, out);
        Path data = Files.writeString(tmp.resolve("input.json"), "{}");
        when(engine.transform(anyString(), eq(true), eq("http://example.org/map"), eq(true)))
                .thenThrow(new Error("Cannot set property not_a_column on omop-person"));

        assertThatThrownBy(() -> service.transform(sm, data.toString(), out.toString()))
                .isInstanceOf(TransformationError.class)
                .hasMessage("Cannot set property not_a_column on omop-person");
        try (var files = Files.list(out)) {
            Path result = files.filter(f -> f.toString().endsWith("_result.json"))
                    .findFirst()
                    .orElseThrow();
            assertThat(Files.readString(result)).contains("Cannot set property not_a_column on omop-person");
        }
    }

    @Test
    void transform_letsAVirtualMachineErrorThrough_asAServerFailure(@TempDir Path tmp) throws Exception {
        // An exhausted JVM is the server's failure, not the map's: it stays "internal" (ADR 0008, #296)
        Path out = tmp.resolve("out");
        StructureMap sm = compileAMap(tmp, out);
        Path data = Files.writeString(tmp.resolve("input.json"), "{}");
        when(engine.transform(anyString(), eq(true), eq("http://example.org/map"), eq(true)))
                .thenThrow(new StackOverflowError());

        assertThatThrownBy(() -> service.transform(sm, data.toString(), out.toString()))
                .isInstanceOf(StackOverflowError.class);
    }

    @Test
    void transform_letsALinkageErrorThrough_asAServerFailure(@TempDir Path tmp) throws Exception {
        // A class missing from the classpath is the server's failure, not the map's (ADR 0008, #296)
        Path out = tmp.resolve("out");
        StructureMap sm = compileAMap(tmp, out);
        Path data = Files.writeString(tmp.resolve("input.json"), "{}");
        when(engine.transform(anyString(), eq(true), eq("http://example.org/map"), eq(true)))
                .thenThrow(new NoClassDefFoundError("org/hl7/fhir/Missing"));

        assertThatThrownBy(() -> service.transform(sm, data.toString(), out.toString()))
                .isInstanceOf(NoClassDefFoundError.class);
    }

    @Test
    void transform_letsAnAssertionErrorThrough_asAServerFailure(@TempDir Path tmp) throws Exception {
        // A broken assertion inside the engine is a bug of the server, not of the map (ADR 0008, #296)
        Path out = tmp.resolve("out");
        StructureMap sm = compileAMap(tmp, out);
        Path data = Files.writeString(tmp.resolve("input.json"), "{}");
        when(engine.transform(anyString(), eq(true), eq("http://example.org/map"), eq(true)))
                .thenThrow(new AssertionError("unexpected state"));

        assertThatThrownBy(() -> service.transform(sm, data.toString(), out.toString()))
                .isInstanceOf(AssertionError.class);
    }

    // Sets the output paths and compiles a map, which creates the params file that transform appends to
    private StructureMap compileAMap(Path tmp, Path out) throws Exception {
        service.setPaths(out.toString());
        Path source = Files.writeString(tmp.resolve("map.fml"), "map");
        when(engine.parseMap(anyString())).thenReturn(new StructureMap().setUrl("http://example.org/map"));
        when(engine.getContext()).thenReturn(mock(SimpleWorkerContext.class));
        return service.compile(source.toString());
    }

    @Test
    void parse_doesNotReportAnEngineCrash_asAnFmlSyntaxError(@TempDir Path tmp) throws Exception {
        // Only the FML parser's FHIRException says something about the map; anything else is a failure of the server
        Path source = Files.writeString(tmp.resolve("map.fml"), "map \"x\" = \"x\"");
        when(engine.parseMap(anyString())).thenThrow(new IllegalStateException("/home/alice/secret"));

        assertThatThrownBy(() -> service.parse(source.toString())).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void parse_reportsAParserRejectionWithoutPosition_asAnFmlSyntaxError(@TempDir Path tmp) throws Exception {
        Path source = Files.writeString(tmp.resolve("map.fml"), "map \"x\" = \"x\"");
        when(engine.parseMap(anyString())).thenThrow(new FHIRException("Unknown group"));

        assertThatThrownBy(() -> service.parse(source.toString())).isInstanceOfSatisfying(ParsingError.class, error -> {
            assertThat(error.getDetail()).isEqualTo("Unknown group");
            assertThat(error.getLine()).isNull();
        });
    }

    @Test
    void validate_wrapsEngineFailureInValidationError() throws Exception {
        when(engine.getValidator(any())).thenThrow(new FHIRException("boom"));

        assertThatThrownBy(() -> service.validate(new StructureMap()))
                .isInstanceOf(ValidationError.class)
                .hasRootCauseMessage("boom"); // #288: the engine's exception reaches the log
    }
}
