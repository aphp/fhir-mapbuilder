package fr.aphp.mapbuilder.mcp;

import fr.aphp.mapbuilder.core.AnswerJson;
import fr.aphp.mapbuilder.core.Engine;
import fr.aphp.mapbuilder.core.FhirPathEvaluations;
import fr.aphp.mapbuilder.core.FhirPathRequest;
import fr.aphp.mapbuilder.core.ResultReport;
import fr.aphp.mapbuilder.core.RunResult;
import fr.aphp.mapbuilder.core.ValidationRuns;
import fr.aphp.mapbuilder.core.ValidationServerProblem;
import io.modelcontextprotocol.json.McpJsonMapper;
import io.modelcontextprotocol.json.TypeRef;
import io.modelcontextprotocol.server.McpStatelessServerFeatures.SyncToolSpecification;
import io.modelcontextprotocol.spec.McpError;
import io.modelcontextprotocol.spec.McpSchema;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import io.modelcontextprotocol.spec.McpSchema.ToolAnnotations;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.hl7.fhir.r4.formats.JsonParser;

/**
 * The agent tools (ADR 0011): each one is an adapter over the same module as its REST twin, and answers a failure as
 * the same {@link ValidationServerProblem}. A domain problem is a tool result with {@code isError}, so the agent can
 * correct itself; an internal one is a protocol error with the generic message.
 */
public final class AgentTools {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(AgentTools.class);

    private static final TypeRef<Map<String, Object>> OBJECT = new TypeRef<>() {};

    private final ValidationRuns runs;
    private final FhirPathEvaluations evaluations;
    private final Engine engine;
    private final McpJsonMapper json;

    public AgentTools(ValidationRuns runs, FhirPathEvaluations evaluations, Engine engine, McpJsonMapper json) {
        this.runs = runs;
        this.evaluations = evaluations;
        this.engine = engine;
        this.json = json;
    }

    /** The agent tools. */
    public List<SyncToolSpecification> specifications() {
        return List.of(parseStructureMap(), validateStructureMap(), evaluateFhirPath(), loadIgPackage());
    }

    private SyncToolSpecification parseStructureMap() {
        McpSchema.Tool tool = McpSchema.Tool.builder()
                .name("parse_structure_map")
                .title("Parse a StructureMap")
                .description("Parses an FML file into its StructureMap, returned as FHIR JSON. Parsing also registers"
                        + " the map in the validation server's engine, so the maps it imports can find it.")
                .inputSchema(inputSchema(Map.of("source", path("The FML file to parse."))))
                .outputSchema(Map.of("type", "object", "description", "The StructureMap, as FHIR JSON."))
                .annotations(ToolAnnotations.builder()
                        .title("Parse a StructureMap")
                        .readOnlyHint(true)
                        .build())
                .build();
        return new SyncToolSpecification(
                tool,
                (context, request) -> answer(() -> {
                    String structureMap = new JsonParser().composeString(runs.parse(argument(request, "source")));
                    return json.readValue(structureMap, OBJECT);
                }));
    }

    private SyncToolSpecification validateStructureMap() {
        McpSchema.Tool tool = McpSchema.Tool.builder()
                .name("validate_structure_map")
                .title("Validate and run a StructureMap")
                .description("Compiles an FML file, validates the StructureMap, transforms a data file with it, then"
                        + " validates the transformation result. Returns the transformation result, the quality report"
                        + " (the findings on the map) and the result report (the findings on the result, with how much"
                        + " of it was checked), and writes them with the parameters log into the output folder.")
                .inputSchema(inputSchema(Map.of(
                        "source", path("The FML file to compile."),
                        "data", path("The data file to transform, in JSON."),
                        "output",
                                path("The folder that receives the files of the run, each prefixed with its"
                                        + " timestamp. The extension uses <workspace>/fml-generated."))))
                .outputSchema(Map.of(
                        "type",
                        "object",
                        "properties",
                        Map.of(
                                "transformationResult", Map.of("type", "object"),
                                "qualityReport", Map.of("type", "array"),
                                "resultReport", resultReportSchema(),
                                "paramsLogFile", Map.of("type", "string"),
                                "resultFile", Map.of("type", "string"),
                                "qualityReportFile", Map.of("type", "string"),
                                "resultReportFile", Map.of("type", "string")),
                        "required",
                        List.of(
                                "transformationResult",
                                "qualityReport",
                                "resultReport",
                                "paramsLogFile",
                                "resultFile",
                                "resultReportFile")))
                .annotations(ToolAnnotations.builder()
                        .title("Validate and run a StructureMap")
                        .readOnlyHint(false)
                        .destructiveHint(false)
                        .build())
                .build();
        return new SyncToolSpecification(
                tool,
                (context, request) -> answer(() -> {
                    RunResult run = runs.run(
                            argument(request, "source"), argument(request, "data"), argument(request, "output"));
                    return json.readValue(AnswerJson.of(run), OBJECT);
                }));
    }

    private static Map<String, Object> resultReportSchema() {
        return Map.of(
                "type",
                "object",
                "properties",
                Map.of(
                        "status",
                        Map.of(
                                "type",
                                "string",
                                "enum",
                                Stream.of(ResultReport.Status.values())
                                        .map(ResultReport.Status::code)
                                        .toList(),
                                "description",
                                "How much of the result was checked. A checked result may still have errors."),
                        "reason",
                        Map.of("type", "string", "description", "Why part or all of the result was not checked."),
                        "findings",
                        Map.of("type", "array")),
                "required",
                List.of("status", "findings"));
    }

    private SyncToolSpecification evaluateFhirPath() {
        Map<String, Object> text = inputSchema(
                Map.of(
                        "type",
                        Map.of(
                                "type",
                                "string",
                                "enum",
                                FhirPathRequest.variableTypes().stream()
                                        .sorted()
                                        .toList(),
                                "description",
                                "The FHIR type of the value: string when absent."),
                        "value",
                        Map.of("type", "string", "description", "The value, as plain text without FHIRPath quotes.")),
                List.of("value"));
        Map<String, Object> element = inputSchema(Map.of(
                "path",
                Map.of(
                        "type",
                        "string",
                        "description",
                        "An element of the data file: one of the paths in `candidates`, copied as is.")));
        McpSchema.Tool tool = McpSchema.Tool.builder()
                .name("evaluate_fhirpath")
                .title("Evaluate a FHIRPath expression")
                .description("Evaluates a FHIRPath expression on a data file, to try an expression of an FML file"
                        + " without running the map. It is evaluated on the input resource, not on the current element"
                        + " of a rule: write a `where` clause from the root of the resource. The variables of the map"
                        + " (%name) need a value. Give `source` and `group`, the FML file and the group that holds the"
                        + " expression: a variable that can only be one element of the data file is then used without"
                        + " asking, and `variables` in the answer says which. The others come back as an error, in"
                        + " `unboundVariables`, with their `candidates` (label, type and path): call again with the"
                        + " `path` of the one you choose, or with the `type` and `value` of one the map computes. When"
                        + " there are none, `reason` says why: `produced-by-map`, `no-element` in this data file, or"
                        + " `not-in-group`; give a `type` and a `value` instead. Without `source`, every variable needs a"
                        + " value in `variables`, and must be written with its %. `mapNotUsed` says why the map could"
                        + " not be used, for example because it does not parse. Parse the maps it imports first."
                        + " Returns the items found, each with its type, its path in the data file unless it is"
                        + " computed, and its value. An empty list means nothing was found.")
                .inputSchema(inputSchema(
                        Map.of(
                                "expression",
                                Map.of("type", "string", "description", "The FHIRPath expression."),
                                "data",
                                path("The data file, in JSON."),
                                "source",
                                path("The FML file the expression comes from, to find the values of its variables."),
                                "group",
                                Map.of(
                                        "type",
                                        "string",
                                        "description",
                                        "The name of the group of `source` that holds the expression."),
                                "variables",
                                Map.of(
                                        "type",
                                        "object",
                                        "description",
                                        "The values of the map's variables, by name without the %.",
                                        "additionalProperties",
                                        Map.of("anyOf", List.of(text, element)))),
                        List.of("expression", "data")))
                .outputSchema(Map.of(
                        "type",
                        "object",
                        "properties",
                        Map.of(
                                "items", Map.of("type", "array"),
                                "variables", Map.of("type", "object"),
                                "mapNotUsed", Map.of("type", "string")),
                        "required",
                        List.of("items", "variables")))
                .annotations(ToolAnnotations.builder()
                        .title("Evaluate a FHIRPath expression")
                        .readOnlyHint(true)
                        .build())
                .build();
        return new SyncToolSpecification(
                tool,
                (context, request) -> answer(() -> json.readValue(
                        AnswerJson.of(
                                evaluations.evaluate(json.convertValue(request.arguments(), FhirPathRequest.class))),
                        OBJECT)));
    }

    private SyncToolSpecification loadIgPackage() {
        McpSchema.Tool tool = McpSchema.Tool.builder()
                .name("load_ig_package")
                .title("Load an IG package")
                .description("Resets the validation server's engine and loads an IG package (.tgz) with its"
                        + " dependencies. The engine is shared by every VS Code window and every agent: ask the user"
                        + " before calling this tool. Returns the packages loaded and the dependencies missing.")
                .inputSchema(inputSchema(Map.of("path", path("The IG package (.tgz) to load."))))
                .outputSchema(Map.of(
                        "type",
                        "object",
                        "properties",
                        Map.of("loaded", Map.of("type", "array"), "missing", Map.of("type", "array")),
                        "required",
                        List.of("loaded", "missing")))
                .annotations(ToolAnnotations.builder()
                        .title("Load an IG package")
                        .readOnlyHint(false)
                        .destructiveHint(true)
                        .build())
                .build();
        return new SyncToolSpecification(
                tool,
                (context, request) -> answer(
                        () -> json.readValue(AnswerJson.of(engine.loadPackage(argument(request, "path"))), OBJECT)));
    }

    @FunctionalInterface
    private interface ToolCall {
        Object call() throws Exception;
    }

    // The tool's answer, or its failure as a problem: a tool result with isError for a domain problem, a protocol
    // error with the generic message for an internal one, whose cause goes to the log only (ADR 0004)
    private CallToolResult answer(ToolCall call) {
        try {
            Object result = call.call();
            return CallToolResult.builder()
                    .addTextContent(json.writeValueAsString(result))
                    .structuredContent(result)
                    .build();
        } catch (Exception | Error failure) {
            // An Error too: the run lets the server's own errors through (#296), and the SDK would send their message
            // to the client, or never answer for a fatal one
            ValidationServerProblem problem = ValidationServerProblem.of(failure);
            if (problem.internal()) {
                log.error("Unexpected error in an agent tool", failure);
                throw McpError.builder(McpSchema.ErrorCodes.INTERNAL_ERROR)
                        .message(problem.detail())
                        .build();
            }
            problem.logTo(log, failure);
            Map<String, Object> structured = structured(problem);
            return CallToolResult.builder()
                    .addTextContent(text(problem, structured))
                    .structuredContent(structured)
                    .isError(true)
                    .build();
        }
    }

    // Many clients only show the text of an error to the agent, which needs what it can choose from, or what is missing
    private String text(ValidationServerProblem problem, Map<String, Object> structured) {
        Map<String, Object> help = new LinkedHashMap<>(structured);
        help.keySet().retainAll(List.of("candidates", "suggestion", "mapNotUsed", "missingDefinitions"));

        String position =
                problem.line() == null ? "" : " (line " + problem.line() + ", column " + problem.column() + ")";
        String text = problem.title() + ": " + problem.detail() + position;
        try {
            return help.isEmpty() ? text : text + "\n" + json.writeValueAsString(help);
        } catch (IOException impossible) {
            throw new UncheckedIOException(impossible);
        }
    }

    // Without the HTTP status, which means nothing here
    private Map<String, Object> structured(ValidationServerProblem problem) {
        try {
            Map<String, Object> structured = new LinkedHashMap<>(json.readValue(AnswerJson.of(problem), OBJECT));
            structured.remove("status");
            return structured;
        } catch (IOException impossible) {
            throw new UncheckedIOException(impossible);
        }
    }

    private static String argument(McpSchema.CallToolRequest request, String name) {
        return (String) request.arguments().get(name);
    }

    private static Map<String, Object> inputSchema(Map<String, Object> properties) {
        return inputSchema(properties, List.copyOf(properties.keySet()));
    }

    private static Map<String, Object> inputSchema(Map<String, Object> properties, List<String> required) {
        return Map.of("type", "object", "properties", properties, "required", required, "additionalProperties", false);
    }

    private static Map<String, Object> path(String description) {
        return Map.of("type", "string", "description", description + " An absolute filesystem path.");
    }
}
