package fr.aphp.mapbuilder.service;

import fr.aphp.mapbuilder.utils.FileUtils;
import java.io.IOException;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.hl7.fhir.utilities.validation.ValidationMessage;

/**
 * The files of one validation run, flat in its output folder, each named after the second the run started:
 * {@code <prefix>_params.log}, {@code <prefix>_result.json}, {@code <prefix>_qa.json} and
 * {@code <prefix>_result-report.json}.
 *
 * <p>The run claims its prefix when it creates its parameters log, its first file. When another run of the same
 * second already holds the prefix, this one takes {@code <prefix>-2}, {@code <prefix>-3}... so no run overwrites the
 * files of another, even when both run at once.
 */
final class RunFiles {

    private static final DateTimeFormatter TIMESTAMP = DateTimeFormatter.ofPattern("yyyy_MM_dd_HH_mm_ss");

    private final Path folder;
    private final String timestamp;

    // Set when the parameters log is created
    private String prefix;
    private boolean qualityReportWritten;

    private RunFiles(Path folder, String timestamp) {
        this.folder = folder;
        this.timestamp = timestamp;
    }

    /** The files of a run starting now; the output folder is created if missing. */
    static RunFiles startingNow(String outputFolder, Clock clock) throws IOException {
        Path folder = Files.createDirectories(Path.of(outputFolder));
        return new RunFiles(folder, LocalDateTime.now(clock).format(TIMESTAMP));
    }

    /** Creates the parameters log with its first content, under the first prefix no other run holds. */
    void createParamsLog(String content) throws IOException {
        for (int attempt = 1; ; attempt++) {
            String candidate = attempt == 1 ? timestamp : timestamp + "-" + attempt;
            try {
                Files.writeString(paramsLog(candidate), content, StandardOpenOption.CREATE_NEW);
                prefix = candidate;
                return;
            } catch (FileAlreadyExistsException taken) {
                // Another run of the same second holds this prefix: try the next one
            }
        }
    }

    void appendToParamsLog(String content) throws IOException {
        FileUtils.writeFile(paramsLog().toString(), content, true);
    }

    void writeResult(String content) throws IOException {
        FileUtils.writeFile(result().toString(), content, false);
    }

    void writeQualityReport(List<ValidationMessage> messages) throws IOException {
        FileUtils.writeFile(qualityReport().toString(), FileUtils.serializeListObject(messages), false);
        qualityReportWritten = true;
    }

    void writeResultReport(ResultReport report) throws IOException {
        FileUtils.writeFile(resultReport().toString(), RunJson.of(report), false);
    }

    Path folder() {
        return folder;
    }

    Path paramsLog() {
        return paramsLog(claimedPrefix());
    }

    Path result() {
        return folder.resolve(claimedPrefix() + "_result.json");
    }

    Path resultReport() {
        return folder.resolve(claimedPrefix() + "_result-report.json");
    }

    /** The quality report file, if the run wrote one. */
    Optional<Path> writtenQualityReport() {
        return qualityReportWritten ? Optional.of(qualityReport()) : Optional.empty();
    }

    private Path qualityReport() {
        return folder.resolve(claimedPrefix() + "_qa.json");
    }

    private Path paramsLog(String candidate) {
        return folder.resolve(candidate + "_params.log");
    }

    private String claimedPrefix() {
        return Objects.requireNonNull(prefix, "The run has not created its parameters log yet");
    }
}
