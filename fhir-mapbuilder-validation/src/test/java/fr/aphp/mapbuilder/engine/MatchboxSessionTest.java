package fr.aphp.mapbuilder.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.core.EngineSession;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.core.model.ValidationError;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import org.hl7.fhir.exceptions.FHIRException;
import org.hl7.fhir.model.core.StructureDefinition;
import org.hl7.fhir.model.utilities.formats.FhirFormat;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.standalone.context.SimpleWorkerContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** How the failures of Matchbox are sorted into the errors of the core, which a real engine does not give on demand. */
class MatchboxSessionTest {

    private static final String MAP_URL = "http://example.org/map";

    final MatchboxEngine engine = mock(MatchboxEngine.class);
    final SimpleWorkerContext context = mock(SimpleWorkerContext.class);
    final StructureMap map = new StructureMap().setUrl(MAP_URL);

    EngineSession session;

    @BeforeEach
    void open() {
        when(engine.getContext()).thenReturn(context);
        session = new EngineHolder(() -> engine, TestPackages.noSource()).open();
    }

    @AfterEach
    void close() {
        session.close();
    }

    @Test
    void aParsedMap_replacesTheOneRegisteredUnderItsUrl() throws Exception {
        org.hl7.fhir.model.fml.StructureMap registered = new org.hl7.fhir.model.fml.StructureMap();
        when(context.hasResource(org.hl7.fhir.model.fml.StructureMap.class, MAP_URL))
                .thenReturn(true);
        when(context.fetchResource(org.hl7.fhir.model.fml.StructureMap.class, MAP_URL))
                .thenReturn(registered);
        when(engine.parseMap("map")).thenReturn(map);

        assertThat(session.parse("map")).isSameAs(map);

        verify(context).dropResource(registered);
        verify(engine).addCanonicalResource(map);
    }

    @Test
    void anEngineCrash_isNotAnFmlSyntaxError() throws Exception {
        // Only the FML parser's FHIRException says something about the map; anything else is a failure of the server
        when(engine.parseMap(anyString())).thenThrow(new IllegalStateException("/home/alice/secret"));

        assertThatThrownBy(() -> session.parse("map")).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void anEngineReadFailure_isNotAnFmlSyntaxErrorEither() throws Exception {
        // Answered as "internal" (ADR 0008)
        IOException readFailure = new IOException("cannot read an imported resource");
        when(engine.parseMap(anyString())).thenThrow(readFailure);

        assertThatThrownBy(() -> session.parse("map"))
                .isInstanceOf(UncheckedIOException.class)
                .hasCause(readFailure);
    }

    @Test
    void aParserRejectionWithoutPosition_isAnFmlSyntaxError() throws Exception {
        when(engine.parseMap(anyString())).thenThrow(new FHIRException("Unknown group"));

        assertThatThrownBy(() -> session.parse("map")).isInstanceOfSatisfying(ParsingError.class, error -> {
            assertThat(error.getDetail()).isEqualTo("Unknown group");
            assertThat(error.getLine()).isNull();
        });
    }

    @Test
    void aValidatorFailure_isAValidationError_withItsCause() throws Exception {
        // With an exception, or with an Error as the engine does; #288: the engine's exception reaches the log
        for (Throwable failure : new Throwable[] {new FHIRException("boom"), new Error("boom")}) {
            whenTheEngineValidatesItFailsWith(failure);

            assertThatThrownBy(() -> session.validate("{}"))
                    .isInstanceOf(ValidationError.class)
                    .hasCause(failure);
        }
    }

    @Test
    void anEngineError_isATransformationError() throws Exception {
        // #296: matchbox-engine refuses some maps with a bare java.lang.Error ("Cannot set property X on Y"). It is
        // the map's error, so it is a "transformation" problem (ADR 0008)
        Error refused = new Error("Cannot set property not_a_column on omop-person");
        when(engine.transform("{}", true, MAP_URL, true)).thenThrow(refused);

        assertThatThrownBy(() -> session.transform("{}", map))
                .isInstanceOf(TransformationError.class)
                .hasMessage("Cannot set property not_a_column on omop-person")
                .hasCause(refused);
    }

    @Test
    void aFailedLookupOfTheDefinitions_doesNotHideTheEnginesFailure() throws Exception {
        map.addStructure().setUrl("http://example.org/A").setMode(StructureMap.StructureMapModelMode.SOURCE);
        when(context.fetchResource(StructureDefinition.class, "http://example.org/A"))
                .thenThrow(new FHIRException("lookup failed"));
        FHIRException failure = new FHIRException("no source");
        when(engine.transform("{}", true, MAP_URL, true)).thenThrow(failure);

        assertThatThrownBy(() -> session.transform("{}", map))
                .isInstanceOf(TransformationError.class)
                .hasMessage("no source")
                .hasCause(failure);
        assertThat(failure.getSuppressed()).singleElement().hasToString(new FHIRException("lookup failed").toString());
    }

    @ParameterizedTest
    @ValueSource(classes = {StackOverflowError.class, NoClassDefFoundError.class, AssertionError.class})
    void aFailureOfTheServer_comesThroughAsItIs(Class<? extends Error> type) throws Exception {
        // An exhausted JVM, a class missing from the classpath or a broken assertion is the server's failure, not the
        // map's: it stays "internal" (ADR 0008, #296)
        Error serverFailure = type.getDeclaredConstructor().newInstance();
        when(engine.transform("{}", true, MAP_URL, true)).thenThrow(serverFailure);
        whenTheEngineValidatesItFailsWith(serverFailure);

        assertThatThrownBy(() -> session.transform("{}", map)).isSameAs(serverFailure);
        assertThatThrownBy(() -> session.validate("{}")).isSameAs(serverFailure);
    }

    // A document is validated against its own type only: no profile
    private void whenTheEngineValidatesItFailsWith(Throwable failure) throws Exception {
        doThrow(failure).when(engine).validate(any(FhirFormat.class), any(InputStream.class), isNull(String.class));
    }
}
