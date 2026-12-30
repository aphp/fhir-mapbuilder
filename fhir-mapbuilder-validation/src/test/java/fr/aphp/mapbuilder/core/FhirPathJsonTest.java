package fr.aphp.mapbuilder.core;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.gson.JsonNull;
import com.google.gson.JsonPrimitive;
import fr.aphp.mapbuilder.core.FhirPathEvaluation.Item;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class FhirPathJsonTest {

    @Test
    void theItemsAndTheVariables_keepTheirOrder_andLeaveOutWhatTheyDoNotHave() {
        Map<String, Item> variables = new LinkedHashMap<>();
        variables.put("z", new Item("HumanName", "Patient.name[0]", null));
        variables.put("a", new Item("string", null, new JsonPrimitive("<x>")));
        FhirPathEvaluation evaluation = new FhirPathEvaluation(
                List.of(
                        new Item("string", "Patient.name[0].family", JsonNull.INSTANCE),
                        new Item("integer", null, new JsonPrimitive(2))),
                variables,
                "It does not parse.");

        assertThat(FhirPathJson.of(evaluation))
                .isEqualTo("{\"items\":[{\"type\":\"string\",\"path\":\"Patient.name[0].family\",\"value\":null},"
                        + "{\"type\":\"integer\",\"value\":2}],"
                        + "\"variables\":{\"z\":{\"type\":\"HumanName\",\"path\":\"Patient.name[0]\"},"
                        + "\"a\":{\"type\":\"string\",\"value\":\"<x>\"}},"
                        + "\"mapNotUsed\":\"It does not parse.\"}");
    }

    @Test
    void aMapThatWasUsed_isNotMentioned() {
        assertThat(FhirPathJson.of(new FhirPathEvaluation(List.of(), Map.of(), null)))
                .isEqualTo("{\"items\":[],\"variables\":{}}");
    }
}
