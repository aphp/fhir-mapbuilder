package fr.aphp.mapbuilder.core;

/**
 * A package and its version, written {@code id#version} as FHIR tools do. The version is the one a manifest states
 * ({@code 2.1.0}, {@code dev}...) or the one a loaded package has.
 */
public record PackageId(String id, String version) {

    /** {@code id#version}, as the manifest of a package lists its dependencies. */
    public static PackageId parse(String idAndVersion) {
        int hash = idAndVersion.indexOf('#');
        if (hash < 0) {
            throw new IllegalArgumentException("Not an id#version: " + idAndVersion);
        }
        return new PackageId(idAndVersion.substring(0, hash), idAndVersion.substring(hash + 1));
    }

    @Override
    public String toString() {
        return id + "#" + version;
    }
}
