package fr.aphp.mapbuilder.service;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import org.apache.commons.lang3.StringUtils;
import org.hl7.fhir.services.elementmodel.Element;

/** What a reader recognises an element of the data file by: {@code Dupont, Marie} for a name (#382). */
final class ElementLabel {

    private static final int MAX_VALUES = 3;
    private static final int MAX_LENGTH = 80;

    // They say little of the element, and come before what does
    private static final Set<String> SKIPPED =
            Set.of("id", "meta", "extension", "modifierExtension", "use", "system", "url", "linkId");

    private ElementLabel() {}

    static String of(Element element) {
        String label = String.join(", ", values(element));
        // An answer says nothing without its question
        Element parent = element.getParentForValidator();
        if ("answer".equals(element.getName()) && parent != null) {
            String question = parent.getNamedChildValue("text", false);
            label = question == null ? label : question + ": " + label;
        }
        return StringUtils.abbreviate(StringUtils.normalizeSpace(label), MAX_LENGTH);
    }

    private static Set<String> values(Element element) {
        if (element.isPrimitive()) {
            return Set.of(StringUtils.defaultString(element.primitiveValue()));
        }
        Set<String> values = new LinkedHashSet<>();
        if ("HumanName".equals(element.fhirType())) {
            add(values, element.getChildrenByName("family"));
            add(
                    values,
                    element.getChildrenByName("given").stream()
                            .map(Element::primitiveValue)
                            .filter(StringUtils::isNotBlank)
                            .collect(Collectors.joining(" ")));
        }
        if (values.isEmpty()) {
            collect(element, values, SKIPPED);
        }
        if (values.isEmpty()) {
            collect(element, values, Set.of());
        }
        return values.isEmpty() ? Set.of(element.fhirType()) : values;
    }

    private static void collect(Element element, Set<String> values, Set<String> skipped) {
        for (Element child : element.getChildList()) {
            if (values.size() >= MAX_VALUES) {
                return;
            }
            if (skipped.contains(child.getName())) {
                continue;
            }
            if (child.isPrimitive()) {
                add(values, child.primitiveValue());
            } else {
                collect(child, values, skipped);
            }
        }
    }

    private static void add(Set<String> values, List<Element> elements) {
        new ArrayList<>(elements).forEach(element -> add(values, element.primitiveValue()));
    }

    private static void add(Set<String> values, String value) {
        if (StringUtils.isNotBlank(value)) {
            values.add(value);
        }
    }
}
