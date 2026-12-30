package fr.aphp.mapbuilder.packages;

import fr.aphp.mapbuilder.core.PackageId;
import java.io.IOException;
import org.hl7.fhir.utilities.npm.NpmPackage;

/** Where the dependencies of an IG package come from (ADR 0009). */
public interface PackageSource {

    /**
     * The package. Its version is passed as the manifest states it ({@code 2.1.0}, {@code dev}, {@code current}...).
     *
     * @throws IOException or any other exception when the package cannot be found or read
     */
    NpmPackage load(PackageId packageId) throws IOException;
}
