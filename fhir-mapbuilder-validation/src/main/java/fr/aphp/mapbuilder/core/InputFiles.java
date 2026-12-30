package fr.aphp.mapbuilder.core;

import fr.aphp.mapbuilder.core.model.FileUnreadableError;
import java.nio.file.Files;
import java.nio.file.Path;

/** The files a request names. The messages name no path: it goes to the log, with the cause (ADR 0004). */
public final class InputFiles {

    private InputFiles() {}

    public static String readFml(String source) throws FileUnreadableError {
        return read(source, "The FML file could not be read. See the validation server logs.");
    }

    public static String readData(String data) throws FileUnreadableError {
        return read(data, "The data file could not be read. See the validation server logs.");
    }

    private static String read(String file, String failure) throws FileUnreadableError {
        try {
            return Files.readString(Path.of(file));
        } catch (Exception exception) {
            throw new FileUnreadableError(failure, exception);
        }
    }
}
