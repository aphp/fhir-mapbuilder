package fr.aphp.mapbuilder.service;

/** The map given with a FHIRPath expression cannot be used: the message says why, and the evaluation goes on (#382). */
final class MapNotUsedException extends Exception {

    private static final long serialVersionUID = 1L;

    MapNotUsedException(String message, Throwable cause) {
        super(message, cause);
    }
}
