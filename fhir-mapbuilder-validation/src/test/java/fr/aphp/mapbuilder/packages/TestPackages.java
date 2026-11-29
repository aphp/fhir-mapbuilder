package fr.aphp.mapbuilder.packages;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.zip.GZIPOutputStream;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream;
import org.hl7.fhir.utilities.npm.NpmPackage;

/** Builds IG packages the way the IG Publisher lays them out: a {@code package/} folder with its manifest. */
public final class TestPackages {

    private TestPackages() {}

    /** A package manifest; {@code dependencies} alternate id and version: {@code "a", "1.0.0", "b", "dev"}. */
    public static String manifest(String id, String version, String... dependencies) {
        return manifestOfFhirVersion("4.0.1", id, version, dependencies);
    }

    /** A manifest of a package of the given FHIR version, such as {@code 5.0.0} for an R5 IG. */
    public static String manifestOfFhirVersion(String fhirVersion, String id, String version, String... dependencies) {
        Map<String, String> deps = new LinkedHashMap<>();
        for (int i = 0; i < dependencies.length; i += 2) {
            deps.put(dependencies[i], dependencies[i + 1]);
        }
        String depsJson = deps.entrySet().stream()
                .map(e -> "\"" + e.getKey() + "\": \"" + e.getValue() + "\"")
                .collect(Collectors.joining(", "));
        return "{\"name\": \"" + id + "\", \"version\": \"" + version + "\", \"fhirVersions\": [\"" + fhirVersion
                + "\"]," + " \"type\": \"IG\", \"dependencies\": {" + depsJson + "}}";
    }

    /** A {@code package.tgz} with the given text files, each placed under {@code package/}. */
    public static byte[] tgz(Map<String, String> files) {
        Map<String, byte[]> bytes = new LinkedHashMap<>();
        files.forEach((name, content) -> bytes.put(name, content.getBytes(StandardCharsets.UTF_8)));
        return tgzOfBytes(bytes);
    }

    /** A {@code package.tgz} with the files of a classpath folder, each placed under {@code package/}. */
    public static byte[] tgzOfResources(String folder, String... names) {
        Map<String, byte[]> files = new LinkedHashMap<>();
        for (String name : names) {
            try (InputStream in = TestPackages.class.getClassLoader().getResourceAsStream(folder + name)) {
                if (in == null) {
                    throw new IllegalArgumentException("No resource " + folder + name);
                }
                files.put(name, in.readAllBytes());
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        }
        return tgzOfBytes(files);
    }

    private static byte[] tgzOfBytes(Map<String, byte[]> files) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (GZIPOutputStream gzip = new GZIPOutputStream(bytes);
                TarArchiveOutputStream tar = new TarArchiveOutputStream(gzip)) {
            for (Map.Entry<String, byte[]> file : files.entrySet()) {
                TarArchiveEntry entry = new TarArchiveEntry("package/" + file.getKey());
                entry.setSize(file.getValue().length);
                tar.putArchiveEntry(entry);
                tar.write(file.getValue());
                tar.closeArchiveEntry();
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return bytes.toByteArray();
    }

    /** A package with no content besides its manifest. */
    public static NpmPackage npm(String id, String version, String... dependencies) {
        return fromTgz(tgz(Map.of("package.json", manifest(id, version, dependencies))));
    }

    /** A package of the given FHIR version with no content besides its manifest. */
    public static NpmPackage npmOfFhirVersion(String fhirVersion, String id, String version, String... dependencies) {
        return fromTgz(tgz(Map.of("package.json", manifestOfFhirVersion(fhirVersion, id, version, dependencies))));
    }

    public static NpmPackage fromTgz(byte[] tgz) {
        try {
            return NpmPackage.fromPackage(new ByteArrayInputStream(tgz));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** A source that has no package at all, for tests whose packages have no dependency. */
    public static PackageSource noSource() {
        return packageId -> {
            throw new IOException("no package source in this test: " + packageId);
        };
    }
}
