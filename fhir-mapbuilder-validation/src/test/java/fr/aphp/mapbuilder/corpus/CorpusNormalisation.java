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
    // The path of a file of the output folder, in the answer to /validate: "<output>", the case, the time of the run
    private static final Pattern OUTPUT_FILE = Pattern.compile(
            "(<output>)(?:\\\\\\\\|/)([^\"/\\\\]+)(?:\\\\\\\\|/)\\d{4}(?:_\\d{2}){5}_([a-z-]+\\.[a-z]+)");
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
     * A file of the output folder, by its name: {@code output-qa.json} and {@code output-result-report.json} hold the
     * validator's findings, which are sorted; the other {@code .json} files are JSON, except {@code result.json} when the transformation failed, which
     * then holds the engine's error text.
     */
    String outputFile(String name, String content) throws JsonProcessingException {
        String start = content.stripLeading();
        boolean isJson = name.endsWith(".json") && (start.startsWith("{") || start.startsWith("["));
        if (!isJson) {
            return text(content);
        }
        return name.equals("output-qa.json") || name.equals("output-result-report.json")
                ? findingsJson(content)
                : json(content);
    }

    /** A JSON document: volatile values replaced, then its canonical form (sorted keys, two-space indent, LF). */
    private String json(String content) throws JsonProcessingException {
        JsonNode node = JSON.readTree(text(content));
        clearVolatileFields(node);
        return canonical(node);
    }

    /**
     * A JSON document that holds findings of the validator: they are sorted first, then the UUIDs are numbered in the
     * sorted document. Numbered first, the UUIDs would keep a trace of the order the validator gave.
     */
    private String findingsJson(String content) throws JsonProcessingException {
        JsonNode node = JSON.readTree(folders(content));
        clearVolatileFields(node);
        return uuids(canonical(sortFindings(node)));
    }

    private static String canonical(JsonNode node) throws JsonProcessingException {
        return JSON.writerWithDefaultPrettyPrinter()
                        .writeValueAsString(JSON.treeToValue(node, Object.class))
                        .replace("\r\n", "\n")
                + "\n";
    }

    /** A text document: LF line endings, absolute folders and UUIDs replaced. */
    String text(String content) {
        return uuids(folders(content));
    }

    // LF line endings, and the absolute folders replaced
    private String folders(String content) {
        String result = content.replace("\r\n", "\n");
        for (Map.Entry<String, String> path : paths.entrySet()) {
            result = result.replace(path.getKey(), path.getValue());
        }
        return OUTPUT_FILE.matcher(result).replaceAll("$1/$2/output-$3");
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

    // Sorts the findings of the documents that hold some, and nothing else: the two report files and the reports of the
    // answer of /validate (rule 6)
    private static JsonNode sortFindings(JsonNode node) {
        if (node instanceof ArrayNode array) {
            return sortMessages(array); // the quality report file
        }
        if (node instanceof ObjectNode object) {
            sortField(object, "findings"); // the result report file
            if (object.path("body") instanceof ObjectNode run) { // the answer of /validate
                sortField(run, "qualityReport");
                if (run.path("resultReport") instanceof ObjectNode report) {
                    sortField(report, "findings");
                }
            }
        }
        return node;
    }

    private static void sortField(ObjectNode object, String name) {
        if (object.path(name) instanceof ArrayNode findings) {
            object.set(name, sortMessages(findings));
        }
    }

    // The validator gives no order guarantee, neither for its findings nor for the slices a finding details in its
    // "sliceInfo": severity, then location, then text, then all the rest, whatever the UUIDs in them
    private static ArrayNode sortMessages(ArrayNode messages) {
        List<JsonNode> sorted = new ArrayList<>();
        for (JsonNode message : messages) {
            if (message instanceof ObjectNode finding) {
                sortField(finding, "sliceInfo");
            }
            sorted.add(message);
        }
        sorted.sort(
                Comparator.<JsonNode>comparingInt(m -> severity(m.path("level").asText()))
                        .thenComparing(m -> withoutUuids(m.path("location").asText()))
                        .thenComparing(m -> withoutUuids(m.path("message").asText()))
                        .thenComparing(m -> withoutUuids(m.toString())));
        ArrayNode result = JsonNodeFactory.instance.arrayNode();
        sorted.forEach(result::add);
        return result;
    }

    private static String withoutUuids(String text) {
        return UUID.matcher(text).replaceAll("<uuid>");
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
        return findingsJson(JSON.writeValueAsString(response));
    }
}
