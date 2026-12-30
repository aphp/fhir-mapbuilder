package fr.aphp.mapbuilder.packages;

import fr.aphp.mapbuilder.core.PackageId;
import java.io.IOException;
import org.hl7.fhir.utilities.npm.FilesystemPackageCacheManager;
import org.hl7.fhir.utilities.npm.NpmPackage;

/**
 * The packages of a FHIR package cache: the cache folder first, then the package servers of
 * {@code ~/.fhir/fhir-settings.json} and the default ones. A package fetched from a server is added to the cache.
 */
public class CachePackageSource implements PackageSource {

    private final FilesystemPackageCacheManager cache;

    public CachePackageSource(FilesystemPackageCacheManager cache) {
        this.cache = cache;
    }

    @Override
    public NpmPackage load(PackageId packageId) throws IOException {
        return cache.loadPackage(packageId.id(), packageId.version());
    }
}
