package fr.aphp.mapbuilder.service;

import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.hl7.fhir.utilities.validation.ValidationMessage;
import org.hl7.fhir.utilities.validation.ValidationMessage.IssueSeverity;

/**
 * The validator's findings on a transformation result, and how much of the result it could check. The status says
 * nothing of conformance: a checked result may have errors. The reason is there unless the result is checked.
 */
public record ResultReport(Status status, Optional<String> reason, List<ValidationMessage> findings) {

    /** How much of the transformation result was checked; {@code code} is its name in the answers and the file. */
    public enum Status {
        CHECKED("checked"),
        PARTIALLY_CHECKED("partially-checked"),
        NOT_CHECKED("not-checked");

        private final String code;

        Status(String code) {
            this.code = code;
        }

        public String code() {
            return code;
        }
    }

    // The validator's id for a meta.profile it could not find, a warning like any other but for this id
    private static final String PROFILE_NOT_FOUND = "VALIDATION_VAL_PROFILE_UNKNOWN_NOT_POLICY";

    public ResultReport {
        findings = List.copyOf(findings);
    }

    /**
     * The report on what the validator found on a result of this type, null when the result has none: a FATAL finding
     * says that the validator could not read what the finding is placed on.
     */
    static ResultReport of(String resourceType, List<ValidationMessage> findings) {
        List<ValidationMessage> unread = findings.stream()
                .filter(finding -> finding.getLevel() == IssueSeverity.FATAL)
                .toList();
        List<ValidationMessage> unreadRoot = unread.stream()
                .filter(finding -> isOnTheRoot(finding, resourceType))
                .toList();
        if (!unreadRoot.isEmpty()) {
            return new ResultReport(Status.NOT_CHECKED, reason(unreadRoot), findings);
        }
        List<ValidationMessage> unchecked = findings.stream()
                .filter(finding -> unread.contains(finding) || PROFILE_NOT_FOUND.equals(finding.getMessageId()))
                .toList();
        if (!unchecked.isEmpty()) {
            return new ResultReport(Status.PARTIALLY_CHECKED, reason(unchecked), findings);
        }
        return new ResultReport(Status.CHECKED, Optional.empty(), findings);
    }

    /** The report when the validator itself failed. */
    static ResultReport notChecked(String reason) {
        return new ResultReport(Status.NOT_CHECKED, Optional.of(reason), List.of());
    }

    // The validator places a finding on the root under the type of the result, which may be a URL, or "$" without a
    // type, or nowhere when it could not read any JSON
    private static boolean isOnTheRoot(ValidationMessage finding, String resourceType) {
        String location = finding.getLocation();
        return location == null || location.equals("$") || location.equals(resourceType);
    }

    // The first message, and how many others there are: a Bundle may repeat the same one for each entry
    private static Optional<String> reason(List<ValidationMessage> findings) {
        List<String> messages = findings.stream()
                .map(ValidationMessage::getMessage)
                .filter(Objects::nonNull)
                .distinct()
                .toList();
        if (messages.isEmpty()) {
            return Optional.of("The validator gave no reason.");
        }
        String others = messages.size() == 1 ? "" : " (and " + (messages.size() - 1) + " more)";
        return Optional.of(messages.get(0) + others);
    }
}
