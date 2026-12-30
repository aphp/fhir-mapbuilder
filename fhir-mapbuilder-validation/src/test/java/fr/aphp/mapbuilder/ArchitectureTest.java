package fr.aphp.mapbuilder;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.Test;

/** The hexagonal architecture of the validation server (ADR 0012). */
class ArchitectureTest {

    private static final JavaClasses SERVER = new ClassFileImporter()
            .withImportOption(new ImportOption.DoNotIncludeTests())
            .importPackages("fr.aphp");

    @Test
    void theCore_usesOnlyWhatTheAdrAllows() {
        // A new entry is a decision: it changes the list of ADR 0012 too
        classes()
                .that()
                .resideInAPackage("fr.aphp.mapbuilder.core..")
                .should()
                .onlyDependOnClassesThat()
                .resideInAnyPackage(
                        "fr.aphp.mapbuilder.core..",
                        "java..",
                        "org.hl7.fhir.r4.model..",
                        "org.hl7.fhir.r4.formats..",
                        "org.hl7.fhir.utilities.validation..",
                        "com.google.gson..",
                        "org.slf4j..")
                .check(SERVER);
    }

    @Test
    void onlyTheEngineAdapter_usesMatchbox() {
        // "service" is an exception until the FHIRPath evaluation moves behind the engine port (#402)
        noClasses()
                .that()
                .resideOutsideOfPackages("fr.aphp.mapbuilder.engine..", "fr.aphp.mapbuilder.service..")
                .should()
                .dependOnClassesThat()
                .resideInAPackage("ch.ahdis.matchbox..")
                .check(SERVER);
    }
}
