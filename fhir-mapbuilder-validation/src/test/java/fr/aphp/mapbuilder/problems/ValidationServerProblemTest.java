package fr.aphp.mapbuilder.problems;

import static org.assertj.core.api.Assertions.assertThat;

import fr.aphp.mapbuilder.core.model.FileUnreadableError;
import fr.aphp.mapbuilder.core.model.PackageUnloadableError;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.core.model.ValidationError;
import java.io.IOException;
import java.io.UncheckedIOException;
import org.junit.jupiter.api.Test;

/** ADR 0008's vocabulary, without any web framework: what each failure of the validation server is answered as. */
class ValidationServerProblemTest {

    @Test
    void aParsingError_isAnFmlSyntaxProblem_atItsPosition() {
        ValidationServerProblem problem = ValidationServerProblem.of(new ParsingError(
                "Error during parsing process: Error @7, 18: Found \"tgt\" expecting \";\"",
                "Found \"tgt\" expecting \";\"",
                7,
                18,
                new RuntimeException()));

        assertThat(problem)
                .isEqualTo(new ValidationServerProblem(
                        "fml-syntax", 422, "FML syntax error", "Found \"tgt\" expecting \";\"", 7, 18));
        assertThat(problem.typeUri()).isEqualTo("urn:fhir-mapbuilder:problem:fml-syntax");
        assertThat(problem.internal()).isFalse();
    }

    @Test
    void aParsingErrorWithoutPosition_hasNoLineNorColumn() {
        ValidationServerProblem problem = ValidationServerProblem.of(
                new ParsingError("Error during parsing process: boom", "boom", null, null, null));

        assertThat(problem.line()).isNull();
        assertThat(problem.column()).isNull();
    }

    @Test
    void aTransformationError_isATransformationProblem_withTheEnginesMessage() {
        ValidationServerProblem problem = ValidationServerProblem.of(
                new TransformationError("Rule \"r1\": no source", new IllegalStateException()));

        assertThat(problem)
                .isEqualTo(new ValidationServerProblem(
                        "transformation", 422, "Transformation error", "Rule \"r1\": no source", null, null));
        assertThat(problem.internal()).isFalse();
    }

    @Test
    void anUnreadableFile_isAFileUnreadableProblem_withTheGenericMessage() {
        ValidationServerProblem problem = ValidationServerProblem.of(new FileUnreadableError(
                "The FML file could not be read. See the validation server logs.",
                new java.nio.file.NoSuchFileException("/home/alice/secret.fml")));

        assertThat(problem)
                .isEqualTo(new ValidationServerProblem(
                        "file-unreadable",
                        500,
                        "Input file unreadable",
                        "The FML file could not be read. See the validation server logs.",
                        null,
                        null));
        assertThat(problem.internal()).isFalse();
    }

    @Test
    void anUnloadablePackage_isAPackageUnloadableProblem() {
        ValidationServerProblem problem = ValidationServerProblem.of(new PackageUnloadableError(
                "The IG package could not be loaded. See the validation server logs.",
                new IOException("/home/alice/ig/package.tgz is not a gzip")));

        assertThat(problem)
                .isEqualTo(new ValidationServerProblem(
                        "package-unloadable",
                        500,
                        "IG package unloadable",
                        "The IG package could not be loaded. See the validation server logs.",
                        null,
                        null));
        assertThat(problem.internal()).isFalse();
    }

    @Test
    void anyOtherFailure_isAnInternalProblem_thatDoesNotEchoItsMessage() {
        // ADR 0004: the cause, which may name a path, goes to the log only
        for (Throwable failure : new Throwable[] {
            new IllegalStateException("/home/alice/secret.key"),
            new ValidationError("engine exploded", new IllegalStateException()),
            new UncheckedIOException(new IOException("io boom")),
            new StackOverflowError()
        }) {
            ValidationServerProblem problem = ValidationServerProblem.of(failure);

            assertThat(problem)
                    .isEqualTo(new ValidationServerProblem(
                            "internal",
                            500,
                            "Internal error",
                            "Unexpected error. See the validation server logs.",
                            null,
                            null));
            assertThat(problem.internal()).isTrue();
        }
    }

    @Test
    void aRejectedToken_isATokenRejectedProblem() {
        ValidationServerProblem problem = ValidationServerProblem.tokenRejected();

        assertThat(problem.type()).isEqualTo("token-rejected");
        assertThat(problem.status()).isEqualTo(401);
        assertThat(problem.title()).isEqualTo("API token rejected");
        assertThat(problem.detail()).isEqualTo("The API token does not match the validation server's.");
    }
}
