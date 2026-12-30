package fr.aphp.mapbuilder.core;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

class PackageLoadJsonTest {

    @Test
    void thePackages_areWrittenAsIdAndVersion() {
        PackageLoad load = new PackageLoad(
                List.of(new PackageId("my.ig", "0.1.0"), new PackageId("fr.core", "2.1.0")),
                List.of(new MissingPackage(new PackageId("aphp.edsh", "dev"), "Isn't <there>.")));

        assertThat(PackageLoadJson.of(load))
                .isEqualTo("{\"loaded\":[\"my.ig#0.1.0\",\"fr.core#2.1.0\"],"
                        + "\"missing\":[{\"package\":\"aphp.edsh#dev\",\"reason\":\"Isn't <there>.\"}]}");
    }
}
