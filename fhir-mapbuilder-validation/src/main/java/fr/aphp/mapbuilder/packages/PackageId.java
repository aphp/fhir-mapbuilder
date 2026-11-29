package fr.aphp.mapbuilder.packages;

import com.fasterxml.jackson.annotation.JsonValue;
import org.hl7.fhir.utilities.npm.NpmPackage;

/**
 * A package and its version, written {@code id#version} as FHIR tools do. The version is the one a manifest states
 * ({@code 2.1.0}, {@code dev}...) or the one a loaded package has.
 */
public record PackageId(String id, String version) {

    /** {@code id#version}, as {@link NpmPackage#dependencies()} lists them. */
    public static PackageId parse(String idAndVersion) {
        int hash = idAndVersion.indexOf('#');
        if (hash < 0) {
            throw new IllegalArgumentException("Not an id#version: " + idAndVersion);
        }
        return new PackageId(idAndVersion.substring(0, hash), idAndVersion.substring(hash + 1));
    }

    public static PackageId of(NpmPackage npm) {
        return new PackageId(npm.name(), npm.version());
    }

    @JsonValue
    @Override
    public String toString() {
        return id + "#" + version;
    }
}
