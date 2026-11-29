package fr.aphp.mapbuilder.service;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import ch.ahdis.matchbox.engine.cli.VersionUtil;
import fr.aphp.mapbuilder.model.FileUnreadableError;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import fr.aphp.mapbuilder.model.ValidationError;
import fr.aphp.mapbuilder.utils.FileUtils;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.regex.Pattern;
import org.hl7.fhir.exceptions.FHIRException;
import org.hl7.fhir.r4.formats.JsonParser;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.r5.elementmodel.Manager;
import org.hl7.fhir.r5.fhirpath.FHIRLexer;
import org.hl7.fhir.utilities.validation.ValidationMessage;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.io.FileSystemResource;
import org.springframework.stereotype.Service;

@Service
public class MatchBoxService {

    private static final Pattern LEXER_POSITION_PREFIX = Pattern.compile("^Error @\\d+, \\d+: ");

    private MatchboxEngine engine;
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(MatchBoxService.class);

    private String paramsPath;
    private String resultPath;
    private String qualityAssessmentPath;

    public MatchBoxService(@Qualifier("matchboxEngineR4") MatchboxEngine matchboxEngine) {
        this.engine = matchboxEngine;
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

        StructureMap sm;
        try {
            sm = engine.parseMap(content);
        } catch (FHIRException exception) {
            // Only the parser's FHIRException says something about the map; any other failure is the server's
            throw parsingError(exception);
        }
        handleExistingResource(sm);
        return sm;
    }

    // The parser's text and, for a lexer error, its position. The lexer prefixes its message with "Error @<l>, <c>: ",
    // which the position already says. At the Matchbox 5 migration (#248) only FHIRLexerException's package changes.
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

            engine.getValidator(Manager.FhirFormat.JSON)
                    .validate(null, messages, stream, Manager.FhirFormat.JSON, new ArrayList<>());
            final List<ValidationMessage> validate = engine.filterValidationMessages(messages);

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
            result = engine.transform(stringData, true, structureMap.getUrl(), true);
        } catch (Exception exception) {
            throw transformationError(exception);
        }
        FileUtils.writeFile(this.resultPath, result, false);

        log.info("End of transformation");
        log.info("All files can be found inside " + FileUtils.createOrRetrieveFolderPath(output));
    }

    // The engine's failure stays the error the user sees; failing to record it in the result file must not hide it
    private TransformationError transformationError(Exception exception) {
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

    public void includePackages(String... args) {
        try {
            boolean result = this.includePackages(getIgs(args));
            if (result) {
                log.info("Packages included successfully.");
            }
        } catch (Exception e) {
            log.error("Error loading packages, message: {}", e.getMessage());
        }
    }

    public static List<String> getIgs(String[] args) {
        List<String> igs = new ArrayList<>();
        for (int i = 0; i < args.length; i++) {
            if ("-ig".equals(args[i])) {
                if (i + 1 < args.length) {
                    igs.add(args[++i]);
                } else {
                    log.warn("Argument '-ig' provided without a value.");
                }
            }
        }
        return igs;
    }

    public boolean includePackages(List<String> igPaths) {
        log.info("Initializing Packages. Memory Info: {}", VersionUtil.getMemory());
        // Load custom implementation guides from igPaths
        return loadCustomGuides(igPaths);
    }

    public boolean resetAndLoadEngine(List<String> packagePaths) {
        this.engine = new MatchboxEngine.MatchboxEngineBuilder().getEngineR4();
        return includePackages(packagePaths);
    }

    /**
     * Loads custom implementation guides from a list of paths.
     */
    public boolean loadCustomGuides(List<String> igPaths) {
        if (igPaths == null || igPaths.isEmpty()) {
            log.warn("No implementation guides found in parameters.");
            return false;
        }

        log.info("Loading packages from output folder. IG paths: {}", String.join(", ", igPaths));
        boolean success = false;

        for (String igPath : igPaths) {
            try (InputStream inputStream = new FileSystemResource(igPath).getInputStream()) {
                engine.loadPackage(inputStream);
                success = true;
            } catch (Exception e) {
                log.error("Error loading package from output folder. IG path: {}", igPath, e);
            }
        }

        return success;
    }

    private void handleExistingResource(StructureMap sm) {
        if (engine.getContext().hasResource(org.hl7.fhir.r5.model.StructureMap.class, sm.getUrl())) {
            engine.getContext()
                    .dropResource(
                            engine.getContext().fetchResource(org.hl7.fhir.r5.model.StructureMap.class, sm.getUrl()));
        }
        engine.addCanonicalResource(sm);
    }
}
