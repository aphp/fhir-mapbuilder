package fr.aphp.mapbuilder.model;

import java.io.Serializable;

/**
 * A StructureDefinition a map declares in {@code uses} that is not in the loaded packages.
 *
 * @param url its canonical URL, as the map writes it
 * @param mode {@code source} or {@code target}
 */
public record MissingDefinition(String url, String mode) implements Serializable {}
