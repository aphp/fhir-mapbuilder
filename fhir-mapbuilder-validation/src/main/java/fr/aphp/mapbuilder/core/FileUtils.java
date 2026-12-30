package fr.aphp.mapbuilder.core;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;

public class FileUtils {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(FileUtils.class);

    // method that wrote a file, append parameter give opportunity to not erase file given in parameter
    public static void writeFile(final String pathToFile, final String stringToWrite, final boolean append)
            throws IOException {
        final Path filePath = Paths.get(pathToFile);

        if (!append) {
            if (Files.exists(filePath)) Files.delete(filePath);

            Files.writeString(filePath, stringToWrite);
        } else {
            Files.writeString(filePath, stringToWrite, StandardOpenOption.APPEND);
        }
        log.info("File created and content written.");
    }
}
