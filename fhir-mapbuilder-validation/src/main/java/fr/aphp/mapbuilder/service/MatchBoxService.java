package fr.aphp.mapbuilder.service;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.model.FileUnreadableError;
import fr.aphp.mapbuilder.model.PackageUnloadableError;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import fr.aphp.mapbuilder.model.ValidationError;
import fr.aphp.mapbuilder.packages.PackageLoad;
import fr.aphp.mapbuilder.utils.FileUtils;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.regex.Pattern;
import org.hl7.fhir.exceptions.FHIRException;
import org.hl7.fhir.model.utilities.formats.FhirFormat;
import org.hl7.fhir.r4.formats.JsonParser;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.services.fhirpath.FHIRLexer;
import org.hl7.fhir.utilities.validation.ValidationMessage;
import org.springframework.stereotype.Service;

@Service
public class MatchBoxService {

    private static final Pattern LEXER_POSITION_PREFIX = Pattern.compile("^Error @\\d+, \\d+: ");

    private final EngineHolder engineHolder;
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(MatchBoxService.class);

    private String paramsPath;
    private String resultPath;
    private String qualityAssessmentPath;

    public MatchBoxService(EngineHolder engineHolder) {
        this.engineHolder = engineHolder;
    }

    // method that set path to files for each case with a datetime formated
    public void setPaths(String outputPath) throws IOException {
        if (outputPath == null) {
            log.error("outputPath is null!");
            return; // You should exit early to prevent null usage below
        }

        String folder = FileUtils.createOrRetrieveFolderPath(outputPath);
        String dateTime = FileUtils.generateDateTimeFormatForPath();

        paramsPath = Paths.get(folder, dateTime + "_params.log").toString();
        resultPath = Paths.get(folder, dateTime + "_result.json").toString();
        qualityAssessmentPath = Paths.get(folder, dateTime + "_qa.json").toString();
    }

    // A parse error passes through as is: it carries the position the extension shows (ADR 0008)
    public StructureMap compile(String source) throws ParsingError, FileUnreadableError, IOException {
        log.info("Start Compiling fml");
        StructureMap sm = parse(source);
        if (sm == null) {
            log.error("StructureMap is null!");
            return null;
        }

        FileUtils.writeFile(paramsPath, "FML : \n\n" + sm + "\n\n", false);
        log.info("End compiling");
        return sm;
    }

    public StructureMap parse(String source) throws ParsingError, FileUnreadableError, IOException {
        if (source == null) {
            log.error("Source is null!");
            return null;
        }

        String content;
        try {
            content = Files.readString(Path.of(source));
        } catch (Exception exception) {
            throw new FileUnreadableError("The FML file could not be read. See the validation server logs.", exception);
        }

        // Parsing registers the map: the engine is written to, so the parse and the registration run as one operation
        return engineHolder.withEngine(engine -> {
            StructureMap sm;
            try {
                sm = engine.parseMap(content);
            } catch (FHIRException exception) {
                // Only the parser's FHIRException says something about the map; any other failure is the server's
                throw parsingError(exception);
            } catch (IOException exception) {
                // The operation may throw one checked type only: a failed read inside it becomes an
                // UncheckedIOException, which the controller answers as "internal" (ADR 0008)
                throw new UncheckedIOException(exception);
            }
            register(engine, sm);
            return sm;
        });
    }

    // The parser's text and, for a lexer error, its position. The lexer prefixes its message with "Error @<l>, <c>: ",
    // which the position already says.
    private static ParsingError parsingError(FHIRException exception) {
        String message = Objects.requireNonNullElse(exception.getMessage(), "The FML parser rejected the map.");
        Integer line = null;
        Integer column = null;
        String detail = message;
        if (exception instanceof FHIRLexer.FHIRLexerException lexerError && lexerError.getLocation() != null) {
            line = lexerError.getLocation().getLine();
            column = lexerError.getLocation().getColumn();
            detail = LEXER_POSITION_PREFIX.matcher(message).replaceFirst("");
        }
        return new ParsingError("Error during parsing process: " + message, detail, line, column, exception);
    }

    // method that validate structureMap passed when called
    public void validate(StructureMap structureMap) throws ValidationError {
        try {
            final List<ValidationMessage> messages = new ArrayList<>();

            final String json = new JsonParser().composeString(structureMap);
            final ByteArrayInputStream stream = new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8));

            final List<ValidationMessage> validate = engineHolder.withEngine(engine -> {
                engine.getValidator(FhirFormat.JSON)
                        .validate(null, messages, stream, FhirFormat.JSON, new ArrayList<>());
                return engine.filterValidationMessages(messages);
            });

            // Write the json to a file to ensure the persistence of the information if we need to persist information
            if (!messages.isEmpty()) {
                FileUtils.writeFile(qualityAssessmentPath, FileUtils.serializeListObject(validate), false);
            }

        } catch (Exception exception) {
            throw new ValidationError("Error during validation process", exception);
        }
    }

    // method that transform the data send in args with engine and structureMap give in parameters
    public void transform(final StructureMap structureMap, String data, String output)
            throws TransformationError, FileUnreadableError, IOException {
        log.info("Start data transformation");
        final String stringData;
        try {
            stringData = Files.readString(Path.of(data));
        } catch (Exception exception) {
            throw new FileUnreadableError(
                    "The data file could not be read. See the validation server logs.", exception);
        }

        // Writing to the output folder is not part of the transformation: its failures are the server's (ADR 0004)
        FileUtils.writeFile(this.paramsPath, "DATA : \n\n" + stringData, true);

        final String result;
        try {
            result = engineHolder.withEngine(engine -> engine.transform(stringData, true, structureMap.getUrl(), true));
        } catch (VirtualMachineError | LinkageError | AssertionError serverFailure) {
            // An exhausted JVM, a broken classpath or a failed assertion is the server's failure, not the map's: it
            // stays "internal" (ADR 0008)
            throw serverFailure;
        } catch (Exception | Error exception) {
            // The engine refuses some maps with a bare java.lang.Error ("Cannot set property X on Y", #296)
            throw transformationError(exception);
        }
        FileUtils.writeFile(this.resultPath, result, false);

        log.info("End of transformation");
        log.info("All files can be found inside " + FileUtils.createOrRetrieveFolderPath(output));
    }

    // The engine's failure stays the error the user sees; failing to record it in the result file must not hide it
    private TransformationError transformationError(Throwable exception) {
        TransformationError error = new TransformationError(
                Objects.requireNonNullElse(
                        exception.getMessage(), "The engine could not transform the data with the map."),
                exception);
        try {
            FileUtils.writeFile(this.resultPath, "Error during transformation process: " + exception, false);
        } catch (IOException writeFailure) {
            error.addSuppressed(writeFailure);
        }
        return error;
    }

    /** A new engine with the IG package and its dependencies (ADR 0009); a failed load keeps the previous engine. */
    public PackageLoad resetAndLoadEngine(String packagePath) throws PackageUnloadableError {
        return engineHolder.replace(packagePath);
    }

    // A map parsed again replaces the one registered under its URL
    private static void register(MatchboxEngine engine, StructureMap sm) {
        if (engine.getContext().hasResource(org.hl7.fhir.model.fml.StructureMap.class, sm.getUrl())) {
            engine.getContext()
                    .dropResource(
                            engine.getContext().fetchResource(org.hl7.fhir.model.fml.StructureMap.class, sm.getUrl()));
        }
        engine.addCanonicalResource(sm);
    }
}
