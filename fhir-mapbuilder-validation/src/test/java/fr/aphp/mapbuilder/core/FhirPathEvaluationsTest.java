package fr.aphp.mapbuilder.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.google.gson.JsonPrimitive;
import fr.aphp.mapbuilder.core.model.FileUnreadableError;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class FhirPathEvaluationsTest {

    private final FakeEngine engine = new FakeEngine();
    private final FhirPathEvaluations evaluations = new FhirPathEvaluations(engine);

    @TempDir
    Path tmp;

    private String data;

    @BeforeEach
    void writeTheData() throws Exception {
        data = Files.writeString(tmp.resolve("data.json"), "the data").toString();
    }

    @Test
    void anEvaluation_givesTheEngineTheTextOfTheFiles_inOneSession() throws Exception {
        String map = Files.writeString(tmp.resolve("map.fml"), "the map").toString();
        engine.evaluation = new FhirPathEvaluation(
                List.of(new FhirPathEvaluation.Item("id", "Patient.id", new JsonPrimitive("p1"))), Map.of(), null);

        assertThat(evaluations.evaluate(new FhirPathRequest("id", data, map, "main", null)))
                .isEqualTo(engine.evaluation);
        assertThat(engine.events).containsExactly("open", "evaluate id on the data with the map", "close");
    }

    @Test
    void withoutASource_theEngineGetsNoMap() throws Exception {
        evaluations.evaluate(new FhirPathRequest("id", data, null, null, null));

        assertThat(engine.events).containsExactly("open", "evaluate id on the data with null", "close");
    }

    @Test
    void anUnreadableFile_isReported_withoutOpeningASession() {
        String absent = tmp.resolve("absent").toString();

        assertThatThrownBy(() -> evaluations.evaluate(new FhirPathRequest("id", absent, null, null, null)))
                .isInstanceOf(FileUnreadableError.class)
                .hasMessageStartingWith("The data file");
        assertThatThrownBy(() -> evaluations.evaluate(new FhirPathRequest("id", data, absent, "main", null)))
                .isInstanceOf(FileUnreadableError.class)
                .hasMessageStartingWith("The FML file");
        assertThat(engine.events).isEmpty();
    }
}
