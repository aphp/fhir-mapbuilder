package fr.aphp.mapbuilder.core;

import java.util.List;

/**
 * What a package load that succeeded gives (ADR 0009).
 *
 * @param loaded the IG package, then the dependencies loaded with it; the packages the engine embeds are not listed
 * @param missing the dependencies that could not be loaded
 */
public record PackageLoad(List<PackageId> loaded, List<MissingPackage> missing) {

    public PackageLoad {
        loaded = List.copyOf(loaded);
        missing = List.copyOf(missing);
    }
}
