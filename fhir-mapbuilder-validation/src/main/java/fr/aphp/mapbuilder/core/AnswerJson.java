package fr.aphp.mapbuilder.core;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import fr.aphp.mapbuilder.core.model.MissingDefinition;
import fr.aphp.mapbuilder.core.model.UnboundVariable;
import java.util.List;
import org.hl7.fhir.utilities.validation.ValidationMessage;

/**
 * What the core returns, as JSON: the one contract of the REST API, of the agent tools and of the report files of a
 * run. The adapters only choose how to send it (ADR 0012). A parsed StructureMap is not here: it is FHIR JSON, which
 * HAPI writes.
 */
public final class AnswerJson {

    // Dates (ValidationMessage.ruleDate) get a fixed pattern: Gson's default is the JDK's locale-dependent format,
    // which differs between JDK 17 and 20+ (#297)
    private static final Gson GSON =
            new GsonBuilder().disableHtmlEscaping().setDateFormat("yyyy-MM-dd").create();

    // For a FHIRPath evaluation: an item without a value says so with a null
    private static final Gson WITH_NULLS =
            new GsonBuilder().disableHtmlEscaping().serializeNulls().create();

    private AnswerJson() {}

    /** A validation run: its transformation result, its two reports and the paths of the files it wrote. */
    public static String of(RunResult run) {
        JsonObject json = new JsonObject();
        json.add("transformationResult", JsonParser.parseString(run.transformationResult()));
        json.add("qualityReport", GSON.toJsonTree(run.qualityReport()));
        json.add("resultReport", tree(run.resultReport()));
        json.addProperty("paramsLogFile", run.paramsLogFile().toString());
        json.addProperty("resultFile", run.resultFile().toString());
        run.qualityReportFile().ifPresent(file -> json.addProperty("qualityReportFile", file.toString()));
        json.addProperty("resultReportFile", run.resultReportFile().toString());
        return GSON.toJson(json);
    }

    /**
     * A FHIRPath evaluation (#376): {@code {"items":[{"type","path","value"}],"variables":{"<name>":{"type","path"}}}},
     * without {@code path} for a computed value. A variable that is not an element of the data file has a {@code value}
     * instead of a {@code path} (#382). {@code mapNotUsed} says why the map could not be used, when one was given.
     */
    public static String of(FhirPathEvaluation evaluation) {
        JsonObject variables = new JsonObject();
        evaluation.variables().forEach((name, item) -> variables.add(name, tree(item)));
        JsonObject json = new JsonObject();
        json.add(
                "items", array(evaluation.items().stream().map(AnswerJson::tree).toList()));
        json.add("variables", variables);
        addIfPresent(json, "mapNotUsed", evaluation.mapNotUsed());
        return WITH_NULLS.toJson(json);
    }

    /**
     * A package load (ADR 0009):
     * {@code {"loaded":["id#version"],"missing":[{"package":"id#version","reason":"..."}]}}.
     */
    public static String of(PackageLoad load) {
        JsonArray loaded = new JsonArray();
        load.loaded().forEach(packageId -> loaded.add(packageId.toString()));
        JsonObject json = new JsonObject();
        json.add("loaded", loaded);
        json.add("missing", array(load.missing().stream().map(AnswerJson::tree).toList()));
        return GSON.toJson(json);
    }

    /**
     * A problem, as {@code application/problem+json} has it (ADR 0008): its type, title, status and detail, then what
     * is particular to this one.
     */
    public static String of(ValidationServerProblem problem) {
        JsonObject json = new JsonObject();
        json.addProperty("type", problem.typeUri());
        json.addProperty("title", problem.title());
        json.addProperty("status", problem.status());
        json.addProperty("detail", problem.detail());
        if (problem.line() != null && problem.column() != null) {
            json.addProperty("line", problem.line());
            json.addProperty("column", problem.column());
        }
        if (!problem.unbound().isEmpty()) {
            JsonArray names = new JsonArray();
            problem.unbound().forEach(variable -> names.add(variable.name()));
            json.add("unboundVariables", names);
        }
        JsonObject candidates = candidates(problem.unbound());
        if (!candidates.isEmpty()) {
            json.add("candidates", candidates);
        }
        addIfPresent(json, "suggestion", problem.suggestion());
        addIfPresent(json, "mapNotUsed", problem.mapNotUsed());
        if (!problem.missingDefinitions().isEmpty()) {
            json.add(
                    "missingDefinitions",
                    array(problem.missingDefinitions().stream()
                            .map(AnswerJson::tree)
                            .toList()));
        }
        return GSON.toJson(json);
    }

    /** The result report, as its file holds it. */
    static String of(ResultReport report) {
        return GSON.toJson(tree(report));
    }

    /** The findings of the validator, as the quality report file holds them. */
    public static String of(List<ValidationMessage> findings) {
        return GSON.toJson(findings);
    }

    private static JsonObject tree(ResultReport report) {
        JsonObject json = new JsonObject();
        json.addProperty("status", report.status().code());
        report.reason().ifPresent(reason -> json.addProperty("reason", reason));
        json.add("findings", GSON.toJsonTree(report.findings()));
        return json;
    }

    private static JsonObject tree(FhirPathEvaluation.Item item) {
        JsonObject json = new JsonObject();
        json.addProperty("type", item.type());
        addIfPresent(json, "path", item.path());
        if (item.value() != null) {
            json.add("value", item.value());
        }
        return json;
    }

    private static JsonObject tree(MissingPackage dependency) {
        JsonObject json = new JsonObject();
        json.addProperty("package", dependency.packageId().toString());
        json.addProperty("reason", dependency.reason());
        return json;
    }

    private static JsonObject tree(MissingDefinition definition) {
        JsonObject json = new JsonObject();
        json.addProperty("url", definition.url());
        json.addProperty("mode", definition.mode());
        return json;
    }

    // By variable: its candidates, or the reason why it has none. Nothing for a variable no map says anything of
    private static JsonObject candidates(List<UnboundVariable> unbound) {
        JsonObject json = new JsonObject();
        for (UnboundVariable variable : unbound) {
            if (variable.reason() == null && variable.candidates().isEmpty()) {
                continue;
            }
            JsonObject candidates = new JsonObject();
            candidates.add(
                    "elements",
                    array(variable.candidates().stream().map(AnswerJson::tree).toList()));
            if (variable.reason() != null) {
                candidates.addProperty("reason", variable.reason().code());
            }
            json.add(variable.name(), candidates);
        }
        return json;
    }

    private static JsonObject tree(UnboundVariable.Candidate candidate) {
        JsonObject json = new JsonObject();
        json.addProperty("label", candidate.label());
        json.addProperty("type", candidate.type());
        if (candidate.path() != null) {
            json.addProperty("path", candidate.path());
        } else {
            json.addProperty("value", candidate.value());
        }
        return json;
    }

    private static JsonArray array(List<? extends JsonElement> elements) {
        JsonArray array = new JsonArray();
        elements.forEach(array::add);
        return array;
    }

    private static void addIfPresent(JsonObject json, String name, String value) {
        if (value != null) {
            json.addProperty(name, value);
        }
    }
}
