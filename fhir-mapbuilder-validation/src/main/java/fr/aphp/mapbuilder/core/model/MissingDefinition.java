package fr.aphp.mapbuilder.core.model;

import java.io.Serializable;

/**
 * A StructureDefinition that is not in the loaded packages: one a map declares in {@code uses}, or the type of a data file.
 *
 * @param url its canonical URL, as the map writes it, or the {@code resourceType} of the data file, which may be a name
 * @param mode {@code source} or {@code target}; {@code source} for a data file
 */
public record MissingDefinition(String url, String mode) implements Serializable {}
