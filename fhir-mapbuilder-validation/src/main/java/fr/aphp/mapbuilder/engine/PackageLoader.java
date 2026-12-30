package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.core.MissingPackage;
import fr.aphp.mapbuilder.core.PackageId;
import fr.aphp.mapbuilder.core.PackageLoad;
import fr.aphp.mapbuilder.core.model.PackageUnloadableError;
import fr.aphp.mapbuilder.packages.PackageResolution;
import fr.aphp.mapbuilder.packages.PackageResolver;
import fr.aphp.mapbuilder.packages.PackageSource;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.hl7.fhir.utilities.npm.NpmPackage;

/** Loads an IG package and its dependencies into an engine (ADR 0009). */
class PackageLoader {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(PackageLoader.class);

    private final PackageResolver resolver;

    PackageLoader(PackageSource source) {
        this.resolver = new PackageResolver(source);
    }

    /**
     * The IG package, then its dependencies. Only the IG package itself failing fails the load: a dependency that
     * cannot be found or loaded is reported in {@link PackageLoad#missing()}.
     */
    PackageLoad load(MatchboxEngine engine, String packagePath) throws PackageUnloadableError {
        NpmPackage root;
        try {
            byte[] tgz = Files.readAllBytes(Path.of(packagePath));
            root = NpmPackage.fromPackage(new ByteArrayInputStream(tgz));
            engine.loadPackage(new ByteArrayInputStream(tgz));
        } catch (Exception exception) {
            throw new PackageUnloadableError(
                    "The IG package could not be loaded. See the validation server logs.", exception);
        }
        log.info("Loaded package {}", PackageResolver.idOf(root));

        PackageResolution resolution = resolver.resolve(root);
        List<PackageId> loaded = new ArrayList<>(List.of(PackageResolver.idOf(root)));
        List<MissingPackage> missing = new ArrayList<>(resolution.missing());
        for (NpmPackage dependency : resolution.dependencies()) {
            PackageId id = PackageResolver.idOf(dependency);
            try {
                engine.loadPackage(asTgz(dependency));
                loaded.add(id);
                log.info("Loaded dependency {}", id);
            } catch (Exception exception) {
                log.warn("Dependency {} was found, but the engine could not load it", id, exception);
                missing.add(MissingPackage.refusedByEngine(id));
            }
        }
        return new PackageLoad(loaded, missing);
    }

    // MatchboxEngine.loadPackage only takes a stream: going through it keeps the lazy terminology loading (#276).
    // A package read from the cache folder holds only its index: save() writes nothing else until the files are read.
    // A package read from a stream already holds its files, and has no folder to read them from.
    private static InputStream asTgz(NpmPackage npm) throws IOException {
        if (npm.getPath() != null) {
            npm.loadAllFiles();
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        npm.save(bytes);
        return new ByteArrayInputStream(bytes.toByteArray());
    }
}
