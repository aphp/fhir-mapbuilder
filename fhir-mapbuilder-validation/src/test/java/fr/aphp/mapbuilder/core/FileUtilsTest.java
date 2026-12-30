package fr.aphp.mapbuilder.core;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class FileUtilsTest {

    @Test
    void writeFile_withoutAppend_writesContent(@TempDir Path tmp) throws IOException {
        Path file = tmp.resolve("result.json");

        FileUtils.writeFile(file.toString(), "hello", false);

        assertThat(Files.readString(file)).isEqualTo("hello");
    }

    @Test
    void writeFile_withoutAppend_overwritesExistingContent(@TempDir Path tmp) throws IOException {
        Path file = tmp.resolve("result.json");
        Files.writeString(file, "old content");

        FileUtils.writeFile(file.toString(), "new", false);

        assertThat(Files.readString(file)).isEqualTo("new");
    }

    @Test
    void writeFile_withAppend_appendsToExistingContent(@TempDir Path tmp) throws IOException {
        Path file = tmp.resolve("params.log");
        Files.writeString(file, "first");

        FileUtils.writeFile(file.toString(), "-second", true);

        assertThat(Files.readString(file)).isEqualTo("first-second");
    }
}
