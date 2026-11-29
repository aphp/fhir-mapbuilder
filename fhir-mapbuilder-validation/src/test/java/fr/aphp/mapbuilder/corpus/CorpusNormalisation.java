package fr.aphp.mapbuilder.corpus;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.node.TextNode;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The closed list of normalisations of the reference corpus. Each one is documented in
 * {@code reference-corpus/NORMALISATION.md}: a field is added only once it proves volatile, never to silence a
 * difference.
 */
final class CorpusNormalisation {

    private static final Pattern UUID =
            Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private static final List<String> SEVERITIES = List.of("FATAL", "ERROR", "WARNING", "INFORMATION");

    private static final ObjectMapper JSON = new ObjectMapper()
            .configure(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS, true)
            .configure(SerializationFeature.INDENT_OUTPUT, true)
            .configure(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS, true);

    private final Map<String, String> paths = new LinkedHashMap<>();

    /** The absolute folders that appear in outputs, and the placeholder each becomes. */
    CorpusNormalisation(Map<Path, String> folders) {
        folders.forEach((folder, placeholder) -> {
            String nativePath = folder.toAbsolutePath().normalize().toString();
            paths.put(nativePath.replace("\\", "\\\\"), placeholder); // as JSON escapes it
            paths.put(nativePath, placeholder);
            paths.put(nativePath.replace('\\', '/'), placeholder);
        });
    }

    /**
     * A file of the output folder, by its name: {@code output-qa.json} is the validation report, whose messages are
     * sorted; the other {@code .json} files are JSON, except {@code result.json} when the transformation failed, which
     * then holds the engine's error text.
     */
    String outputFile(String name, String content) throws JsonProcessingException {
        String start = content.stripLeading();
        boolean isJson = name.endsWith(".json") && (start.startsWith("{") || start.startsWith("["));
        return isJson ? json(content, name.equals("output-qa.json")) : text(content);
    }

    /** A JSON document: volatile values replaced, then its canonical form (sorted keys, two-space indent, LF). */
    private String json(String content, boolean qualityAssessment) throws JsonProcessingException {
        JsonNode node = JSON.readTree(text(content));
        clearVolatileFields(node);
        if (qualityAssessment && node instanceof ArrayNode messages) {
            node = sortMessages(messages);
        }
        return JSON.writerWithDefaultPrettyPrinter()
                        .writeValueAsString(JSON.treeToValue(node, Object.class))
                        .replace("\r\n", "\n")
                + "\n";
    }

    /** A text document: LF line endings, absolute folders and UUIDs replaced. */
    String text(String content) {
        String result = content.replace("\r\n", "\n");
        for (Map.Entry<String, String> path : paths.entrySet()) {
            result = result.replace(path.getKey(), path.getValue());
        }
        return uuids(result);
    }

    // Generated identifiers: each distinct UUID becomes <uuid-n>, numbered by first appearance in the document, so a
    // reference to a generated resource still points at the same placeholder.
    private static String uuids(String content) {
        Map<String, String> seen = new LinkedHashMap<>();
        Matcher matcher = UUID.matcher(content);
        StringBuilder result = new StringBuilder();
        while (matcher.find()) {
            String placeholder = seen.computeIfAbsent(
                    matcher.group().toLowerCase(Locale.ROOT), key -> "<uuid-" + (seen.size() + 1) + ">");
            matcher.appendReplacement(result, Matcher.quoteReplacement(placeholder));
        }
        matcher.appendTail(result);
        return result.toString();
    }

    // Timestamps the engine writes at run time: Bundle.timestamp and meta.lastUpdated.
    private static void clearVolatileFields(JsonNode node) {
        if (node instanceof ObjectNode object) {
            if (object.path("resourceType").asText().equals("Bundle") && object.has("timestamp")) {
                object.set("timestamp", TextNode.valueOf("<timestamp>"));
            }
            if (object.get("meta") instanceof ObjectNode meta && meta.has("lastUpdated")) {
                meta.set("lastUpdated", TextNode.valueOf("<timestamp>"));
            }
            for (Iterator<JsonNode> it = object.elements(); it.hasNext(); ) {
                clearVolatileFields(it.next());
            }
        } else if (node instanceof ArrayNode array) {
            array.forEach(CorpusNormalisation::clearVolatileFields);
        }
    }

    // The validator gives no order guarantee: severity, then location, then text
    private static ArrayNode sortMessages(ArrayNode messages) {
        List<JsonNode> sorted = new ArrayList<>();
        messages.forEach(sorted::add);
        sorted.sort(
                Comparator.<JsonNode>comparingInt(m -> severity(m.path("level").asText()))
                        .thenComparing(m -> m.path("location").asText())
                        .thenComparing(m -> m.path("message").asText()));
        ArrayNode result = JsonNodeFactory.instance.arrayNode();
        sorted.forEach(result::add);
        return result;
    }

    private static int severity(String level) {
        int index = SEVERITIES.indexOf(level);
        return index < 0 ? SEVERITIES.size() : index;
    }

    /** An HTTP answer as one JSON document: its status, its full content type and its body. */
    String response(int status, String contentType, String body) throws JsonProcessingException {
        Map<String, Object> response = new TreeMap<>();
        response.put("status", status);
        response.put("contentType", contentType);
        Object parsed;
        try {
            parsed = body.isBlank() ? body : JSON.readTree(body);
        } catch (JsonProcessingException notJson) {
            parsed = body;
        }
        response.put("body", parsed);
        return json(JSON.writeValueAsString(response), false);
    }
}
