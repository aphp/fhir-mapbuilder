package fr.aphp.mapbuilder.core;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

/** A package load as JSON: the one answer of the REST API and of the agent tool (ADR 0009). */
public final class PackageLoadJson {

    private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();

    private PackageLoadJson() {}

    /** {@code {"loaded":["id#version"],"missing":[{"package":"id#version","reason":"..."}]}}. */
    public static String of(PackageLoad load) {
        JsonArray loaded = new JsonArray();
        load.loaded().forEach(packageId -> loaded.add(packageId.toString()));
        JsonArray missing = new JsonArray();
        for (MissingPackage dependency : load.missing()) {
            JsonObject json = new JsonObject();
            json.addProperty("package", dependency.packageId().toString());
            json.addProperty("reason", dependency.reason());
            missing.add(json);
        }
        JsonObject json = new JsonObject();
        json.add("loaded", loaded);
        json.add("missing", missing);
        return GSON.toJson(json);
    }
}
