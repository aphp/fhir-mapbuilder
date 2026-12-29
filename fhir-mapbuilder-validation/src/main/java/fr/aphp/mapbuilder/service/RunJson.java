package fr.aphp.mapbuilder.service;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import fr.aphp.mapbuilder.utils.FileUtils;
import java.util.List;
import org.hl7.fhir.utilities.validation.ValidationMessage;

/** A validation run as JSON: the one answer of the REST API and of the agent tool, and the result report file. */
public final class RunJson {

    private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();

    private RunJson() {}

    /** The run: its transformation result, its two reports and the paths of the files it wrote. */
    public static String of(RunResult run) {
        JsonObject json = new JsonObject();
        json.add("transformationResult", JsonParser.parseString(run.transformationResult()));
        json.add("qualityReport", findings(run.qualityReport()));
        json.add("resultReport", tree(run.resultReport()));
        json.addProperty("paramsLogFile", run.paramsLogFile().toString());
        json.addProperty("resultFile", run.resultFile().toString());
        run.qualityReportFile().ifPresent(file -> json.addProperty("qualityReportFile", file.toString()));
        json.addProperty("resultReportFile", run.resultReportFile().toString());
        return GSON.toJson(json);
    }

    static String of(ResultReport report) {
        return GSON.toJson(tree(report));
    }

    private static JsonObject tree(ResultReport report) {
        JsonObject json = new JsonObject();
        json.addProperty("status", report.status().code());
        report.reason().ifPresent(reason -> json.addProperty("reason", reason));
        json.add("findings", findings(report.findings()));
        return json;
    }

    // The findings as the _qa.json file holds them
    private static JsonElement findings(List<ValidationMessage> findings) {
        return JsonParser.parseString(FileUtils.serializeListObject(findings));
    }
}
