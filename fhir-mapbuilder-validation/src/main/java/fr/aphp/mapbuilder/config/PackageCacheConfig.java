package fr.aphp.mapbuilder.config;

import fr.aphp.mapbuilder.packages.CachePackageSource;
import fr.aphp.mapbuilder.packages.PackageSource;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.hl7.fhir.utilities.npm.FilesystemPackageCacheManager;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** The FHIR package cache the dependencies of the IG packages come from (ADR 0009). */
@Configuration
public class PackageCacheConfig {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(PackageCacheConfig.class);

    /**
     * The extension's cache by default, so what it downloaded for completion is found without network. The folder is
     * created when absent, as on a machine that never used a FHIR tool: the cache manager refuses a missing folder.
     */
    @Bean
    public PackageSource packageSource(
            @Value("${mapbuilder.packages.cache:${user.home}/.fhir/packages}") String cacheFolder) throws IOException {
        log.info("Package cache: {}", cacheFolder);
        Files.createDirectories(Path.of(cacheFolder));
        return new CachePackageSource(new FilesystemPackageCacheManager.Builder()
                .withCacheFolder(cacheFolder)
                .build());
    }
}
