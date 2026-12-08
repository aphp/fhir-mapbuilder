package fr.aphp.mapbuilder.corpus;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import org.hl7.fhir.utilities.npm.FilesystemPackageCacheManager;

/**
 * The package cache of the reference corpus: the public dependencies of the IGs come from packages.fhir.org into a
 * cache of their own, which the CI caches, and {@code aphp.fhir.fr.edsh} is installed there as {@code #dev} from the
 * copied package, as {@code aphp.fhir.fr.dm} asks for it.
 */
final class CorpusPackages {

    static final Path CORPUS = Path.of("src", "test", "resources", "reference-corpus")
            .toAbsolutePath()
            .normalize();
    static final Path CACHE = Path.of(System.getProperty("user.home"), ".fhir", "reference-corpus-packages");

    private CorpusPackages() {}

    static void installTheEdshPackageAsDev() throws IOException {
        Files.createDirectories(CACHE);
        FilesystemPackageCacheManager cache = new FilesystemPackageCacheManager.Builder()
                .withCacheFolder(CACHE.toString())
                .build();
        try (InputStream tgz = Files.newInputStream(CORPUS.resolve("packages/aphp.fhir.fr.edsh.tgz"))) {
            cache.addPackageToCache("aphp.fhir.fr.edsh", "dev", tgz, "reference corpus");
        }
    }
}
