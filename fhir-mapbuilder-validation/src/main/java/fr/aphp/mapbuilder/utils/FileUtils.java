package fr.aphp.mapbuilder.utils;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.util.List;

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

    public static String serializeListObject(final List<?> list) {
        // Use Gson to serialize the list. Dates (ValidationMessage.ruleDate) get a fixed pattern: Gson's default is the
        // JDK's locale-dependent format, which differs between JDK 17 and 20+ (#297)
        final Gson gson = new GsonBuilder()
                .disableHtmlEscaping()
                .setDateFormat("yyyy-MM-dd")
                .create();
        return gson.toJson(list);
    }
}
