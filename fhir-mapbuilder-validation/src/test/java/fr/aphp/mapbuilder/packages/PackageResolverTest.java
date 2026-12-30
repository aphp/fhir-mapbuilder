package fr.aphp.mapbuilder.packages;

import static fr.aphp.mapbuilder.packages.TestPackages.npm;
import static org.assertj.core.api.Assertions.assertThat;

import fr.aphp.mapbuilder.core.MissingPackage;
import fr.aphp.mapbuilder.core.PackageId;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.hl7.fhir.utilities.npm.NpmPackage;
import org.junit.jupiter.api.Test;

class PackageResolverTest {

    /** Serves the packages it was given, and fails for any other, as the cache does for an unknown package. */
    static final class FakeSource implements PackageSource {
        final Map<PackageId, NpmPackage> packages = new HashMap<>();
        final List<String> requested = new ArrayList<>();

        FakeSource with(NpmPackage npm) {
            packages.put(PackageResolver.idOf(npm), npm);
            return this;
        }

        @Override
        public NpmPackage load(PackageId packageId) throws IOException {
            requested.add(packageId.toString());
            NpmPackage npm = packages.get(packageId);
            if (npm == null) {
                throw new IOException("Unable to find package " + packageId + " at /home/someone/.fhir");
            }
            return npm;
        }
    }

    private static List<String> ids(List<NpmPackage> packages) {
        return packages.stream().map(p -> PackageResolver.idOf(p).toString()).toList();
    }

    @Test
    void resolve_loadsTheDependenciesOfTheDependencies() {
        FakeSource source = new FakeSource()
                .with(npm("fr.core", "2.1.0", "uv.sdc", "3.0.0"))
                .with(npm("uv.sdc", "3.0.0"));

        PackageResolution resolution = new PackageResolver(source).resolve(npm("my.ig", "0.1.0", "fr.core", "2.1.0"));

        assertThat(ids(resolution.dependencies())).containsExactly("fr.core#2.1.0", "uv.sdc#3.0.0");
        assertThat(resolution.missing()).isEmpty();
    }

    @Test
    void resolve_loadsAPackageOnce_whenTwoDependenciesShareIt() {
        FakeSource source = new FakeSource()
                .with(npm("fr.core", "2.1.0", "uv.sdc", "3.0.0"))
                .with(npm("fr.annuaire", "1.1.0", "uv.sdc", "3.0.0"))
                .with(npm("uv.sdc", "3.0.0"));

        PackageResolution resolution =
                new PackageResolver(source).resolve(npm("my.ig", "0.1.0", "fr.core", "2.1.0", "fr.annuaire", "1.1.0"));

        assertThat(ids(resolution.dependencies()))
                .containsExactly("fr.core#2.1.0", "fr.annuaire#1.1.0", "uv.sdc#3.0.0");
        assertThat(source.requested).containsOnlyOnce("uv.sdc#3.0.0");
    }

    @Test
    void resolve_skipsThePackagesTheEngineAlreadyEmbeds() {
        FakeSource source = new FakeSource();

        PackageResolution resolution = new PackageResolver(source)
                .resolve(npm(
                        "my.ig",
                        "0.1.0",
                        "hl7.fhir.r4.core",
                        "4.0.1",
                        "hl7.terminology.r4",
                        "6.2.0",
                        "hl7.terminology",
                        "6.2.0",
                        "hl7.fhir.uv.extensions.r4",
                        "5.2.0",
                        "hl7.fhir.uv.extensions",
                        "5.2.0",
                        "hl7.fhir.uv.xver-r5.r4",
                        "0.1.0"));

        assertThat(resolution.dependencies()).isEmpty();
        assertThat(resolution.missing()).isEmpty();
        assertThat(source.requested).isEmpty();
    }

    @Test
    void resolve_reportsAMissingDependency_andLoadsTheOthers() {
        FakeSource source = new FakeSource().with(npm("fr.core", "2.1.0"));

        PackageResolution resolution =
                new PackageResolver(source).resolve(npm("my.ig", "0.1.0", "aphp.edsh", "dev", "fr.core", "2.1.0"));

        assertThat(ids(resolution.dependencies())).containsExactly("fr.core#2.1.0");
        // "dev" goes to the source as the manifest states it: the cache knows how to resolve it
        assertThat(source.requested).contains("aphp.edsh#dev");
        assertThat(resolution.missing())
                .containsExactly(new MissingPackage(
                        new PackageId("aphp.edsh", "dev"),
                        "Not found in the package cache or on the package servers."));
    }

    @Test
    void resolve_keepsTheVersionNearestToTheIg_whenTwoVersionsOfAPackageAreAskedFor() {
        FakeSource source = new FakeSource()
                .with(npm("fr.annuaire", "1.1.0", "fr.core", "2.0.0"))
                .with(npm("fr.core", "2.1.0"))
                .with(npm("fr.core", "2.0.0"));

        PackageResolution resolution =
                new PackageResolver(source).resolve(npm("my.ig", "0.1.0", "fr.annuaire", "1.1.0", "fr.core", "2.1.0"));

        assertThat(ids(resolution.dependencies())).containsExactly("fr.annuaire#1.1.0", "fr.core#2.1.0");
        assertThat(source.requested).doesNotContain("fr.core#2.0.0");
    }

    @Test
    void resolve_ignoresADependencyOnTheRootItself() {
        FakeSource source = new FakeSource().with(npm("fr.core", "2.1.0", "my.ig", "0.1.0"));

        PackageResolution resolution = new PackageResolver(source).resolve(npm("my.ig", "0.1.0", "fr.core", "2.1.0"));

        assertThat(ids(resolution.dependencies())).containsExactly("fr.core#2.1.0");
        assertThat(source.requested).doesNotContain("my.ig#0.1.0");
    }

    @Test
    void resolve_skipsTheCorePackagesOfEveryFhirVersion() {
        FakeSource source = new FakeSource();

        PackageResolution resolution = new PackageResolver(source)
                .resolve(npm(
                        "my.ig",
                        "0.1.0",
                        "hl7.fhir.r5.core",
                        "5.0.0",
                        "hl7.fhir.r4b.core",
                        "4.3.0",
                        "hl7.fhir.r4.examples",
                        "4.0.1",
                        "hl7.terminology.r5",
                        "6.0.2",
                        "hl7.fhir.uv.extensions.r5",
                        "5.1.0"));

        assertThat(resolution.dependencies()).isEmpty();
        assertThat(resolution.missing()).isEmpty();
        assertThat(source.requested).isEmpty();
    }

    @Test
    void resolve_reportsADependencyOfAnotherFhirVersion_andSkipsItsOwnDependencies() {
        FakeSource source = new FakeSource()
                .with(TestPackages.npmOfFhirVersion("5.0.0", "org.sql-on-fhir.ig", "2.0.0", "r5.only", "1.0.0"))
                .with(TestPackages.npmOfFhirVersion("5.0.0", "r5.only", "1.0.0"));

        PackageResolution resolution =
                new PackageResolver(source).resolve(npm("my.ig", "0.1.0", "org.sql-on-fhir.ig", "2.0.0"));

        assertThat(resolution.dependencies()).isEmpty();
        assertThat(resolution.missing())
                .containsExactly(new MissingPackage(
                        new PackageId("org.sql-on-fhir.ig", "2.0.0"),
                        "FHIR 5.0.0 package, not loaded into the R4 engine."));
        assertThat(source.requested).doesNotContain("r5.only#1.0.0");
    }
}
