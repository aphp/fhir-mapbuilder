package fr.aphp.mapbuilder.packages;

import java.util.List;

/**
 * What {@code /api/matchbox/resetAndLoadEngine} answers on success (ADR 0009).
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
