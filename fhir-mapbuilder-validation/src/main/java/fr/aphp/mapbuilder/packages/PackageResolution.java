package fr.aphp.mapbuilder.packages;

import fr.aphp.mapbuilder.core.MissingPackage;
import java.util.List;
import org.hl7.fhir.utilities.npm.NpmPackage;

/**
 * The dependencies of a package, nearest first, and those that could not be found.
 *
 * @param dependencies the packages to load besides the root, nearest first
 * @param missing the dependencies that could not be found
 */
public record PackageResolution(List<NpmPackage> dependencies, List<MissingPackage> missing) {

    public PackageResolution {
        dependencies = List.copyOf(dependencies);
        missing = List.copyOf(missing);
    }
}
