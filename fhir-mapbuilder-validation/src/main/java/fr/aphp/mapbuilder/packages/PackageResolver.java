package fr.aphp.mapbuilder.packages;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.hl7.fhir.utilities.npm.NpmPackage;

/** Finds the transitive dependencies of an IG package (ADR 0009). */
public class PackageResolver {

    // MatchboxEngineBuilder.getEngineR4() loads these from its own jar, whatever version an IG asks for. IGs name the
    // terminology and extensions packages with or without their ".r4" suffix.
    private static final Set<String> EMBEDDED = Set.of(
            "hl7.fhir.r4.core",
            "hl7.terminology",
            "hl7.terminology.r4",
            "hl7.fhir.uv.extensions",
            "hl7.fhir.uv.extensions.r4");
    private static final String EMBEDDED_XVER_PREFIX = "hl7.fhir.uv.xver";
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(PackageResolver.class);

    private final PackageSource source;

    public PackageResolver(PackageSource source) {
        this.source = source;
    }

    public PackageResolution resolve(NpmPackage root) {
        List<NpmPackage> dependencies = new ArrayList<>();
        List<MissingPackage> missing = new ArrayList<>();
        Map<String, String> versionById = new HashMap<>(Map.of(root.name(), root.version()));
        Deque<NpmPackage> toVisit = new ArrayDeque<>(List.of(root));
        while (!toVisit.isEmpty()) {
            for (String stated : toVisit.removeFirst().dependencies()) {
                PackageId dependency = PackageId.parse(stated);
                if (isEmbedded(dependency.id())) {
                    continue;
                }
                // Breadth first: the version already kept is the one nearest to the IG
                String kept = versionById.putIfAbsent(dependency.id(), dependency.version());
                if (kept != null) {
                    if (!kept.equals(dependency.version())) {
                        log.warn("Dependency {} is asked for, but version {} is already kept", dependency, kept);
                    }
                    continue;
                }
                try {
                    NpmPackage npm = source.load(dependency);
                    dependencies.add(npm);
                    toVisit.addLast(npm);
                } catch (Exception e) {
                    // The cause may name a path of the cache: the log gets it, the response does not (ADR 0004)
                    log.warn("Dependency {} of the loaded packages could not be loaded", dependency, e);
                    missing.add(MissingPackage.notFound(dependency));
                }
            }
        }
        return new PackageResolution(dependencies, missing);
    }

    private static boolean isEmbedded(String id) {
        return EMBEDDED.contains(id) || id.startsWith(EMBEDDED_XVER_PREFIX);
    }
}
