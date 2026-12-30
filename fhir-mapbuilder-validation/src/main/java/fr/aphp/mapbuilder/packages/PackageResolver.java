package fr.aphp.mapbuilder.packages;

import fr.aphp.mapbuilder.core.MissingPackage;
import fr.aphp.mapbuilder.core.PackageId;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.hl7.fhir.utilities.npm.NpmPackage;

/** Finds the transitive dependencies of an IG package (ADR 0009). */
public class PackageResolver {

    // The core packages of every FHIR version: core, examples, terminology, extensions and xver. The engine embeds the
    // R4 ones, whatever version an IG asks for; those of another FHIR version have no place in an R4 engine, where
    // they make the canonical URLs of the core ambiguous. IGs name some of them with or without a version suffix.
    private static final List<Pattern> CORE_PACKAGES = List.of(
            Pattern.compile("hl7\\.fhir\\.r\\d+b?\\.[a-z]+"),
            Pattern.compile("hl7\\.terminology(\\..+)?"),
            Pattern.compile("hl7\\.fhir\\.uv\\.extensions(\\..+)?"),
            Pattern.compile("hl7\\.fhir\\.uv\\.xver.*"));
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(PackageResolver.class);

    private final PackageSource source;

    public PackageResolver(PackageSource source) {
        this.source = source;
    }

    /** The id and version a package gives itself. */
    public static PackageId idOf(NpmPackage npm) {
        return new PackageId(npm.name(), npm.version());
    }

    public PackageResolution resolve(NpmPackage root) {
        List<NpmPackage> dependencies = new ArrayList<>();
        List<MissingPackage> missing = new ArrayList<>();
        Map<String, String> versionById = new HashMap<>(Map.of(root.name(), root.version()));
        Deque<NpmPackage> toVisit = new ArrayDeque<>(List.of(root));
        while (!toVisit.isEmpty()) {
            for (String stated : toVisit.removeFirst().dependencies()) {
                PackageId dependency = PackageId.parse(stated);
                if (isCorePackage(dependency.id())) {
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
                NpmPackage npm;
                try {
                    npm = source.load(dependency);
                } catch (Exception e) {
                    // The cause may name a path of the cache: the log gets it, the response does not (ADR 0004)
                    log.warn("Dependency {} of the loaded packages could not be loaded", dependency, e);
                    missing.add(MissingPackage.notFound(dependency));
                    continue;
                }
                // Neither it nor its own dependencies, which are of its FHIR version too
                if (!isR4(npm)) {
                    log.warn(
                            "Dependency {} is a FHIR {} package: not loaded into the R4 engine",
                            dependency,
                            npm.fhirVersion());
                    missing.add(MissingPackage.otherFhirVersion(dependency, npm.fhirVersion()));
                    continue;
                }
                dependencies.add(npm);
                toVisit.addLast(npm);
            }
        }
        return new PackageResolution(dependencies, missing);
    }

    private static boolean isCorePackage(String id) {
        return CORE_PACKAGES.stream().anyMatch(pattern -> pattern.matcher(id).matches());
    }

    // A package that states no FHIR version is taken as R4, as the engine does
    private static boolean isR4(NpmPackage npm) {
        String fhirVersion = npm.fhirVersion();
        return fhirVersion == null || fhirVersion.startsWith("4.0.");
    }
}
