package fr.aphp.mapbuilder.packages;

import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * A dependency that could not be loaded.
 *
 * @param packageId the dependency, as the manifest that asked for it states it; {@code package} in JSON
 * @param reason a generic text, without any path (ADR 0004)
 */
public record MissingPackage(@JsonProperty("package") PackageId packageId, String reason) {

    /** Neither the package cache nor the package servers have it. */
    public static MissingPackage notFound(PackageId packageId) {
        return new MissingPackage(packageId, "Not found in the package cache or on the package servers.");
    }

    /** Found, but the engine could not load it. */
    public static MissingPackage refusedByEngine(PackageId packageId) {
        return new MissingPackage(packageId, "Found, but the engine could not load it.");
    }
}
