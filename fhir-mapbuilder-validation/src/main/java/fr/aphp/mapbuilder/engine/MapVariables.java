package fr.aphp.mapbuilder.engine;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.core.VariableType;
import fr.aphp.mapbuilder.core.model.UnboundVariable;
import java.io.IOException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Consumer;
import org.hl7.fhir.exceptions.FHIRException;
import org.hl7.fhir.model.Base;
import org.hl7.fhir.model.fml.StructureMap;
import org.hl7.fhir.model.fml.StructureMap.StructureMapConstComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupInputComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupRuleComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupRuleSourceComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupRuleTargetComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapTransformVS;
import org.hl7.fhir.services.elementmodel.Element;
import org.hl7.fhir.services.fhirpath.ExpressionNode;

/** The variables of one group of a map, and the values each one can have in a data file (#382). */
final class MapVariables {

    // The parser gives it to the variables of `src.a -> tgt.a;`, which nobody wrote
    private static final String GENERATED_NAME = "vvv";

    private final MatchboxEngine engine;
    private final StructureMap map;
    private final MapImports imports;
    // The map that declares the group: the one given, or one it imports
    private final MapRules.GroupOf declared;
    private final StructureMapGroupComponent group;
    // The names the group defines, and whether a value of the data file can be under each
    private final Map<String, Boolean> names = new HashMap<>();
    private final Map<String, Proposals> proposals = new HashMap<>();

    private MapVariables(MatchboxEngine engine, StructureMap map, MapImports imports, MapRules.GroupOf declared) {
        this.engine = engine;
        this.map = map;
        this.imports = imports;
        this.declared = declared;
        this.group = declared.group();
        declared.map().getConstList().stream()
                .map(StructureMapConstComponent::getName)
                .forEach(name -> define(name, true));
        group.getInputList().forEach(input -> define(input.getName(), MapRules.isSource(input)));
        rules(group, rule -> {
            rule.getSourceList().forEach(source -> define(source.getVariable(), true));
            rule.getTargetList().forEach(target -> define(target.getVariable(), readsTheData(target)));
        });
    }

    /**
     * The variables of the group, of this map or of one it imports. The map is read as it is in {@code fml}, and is not
     * registered in the engine.
     */
    static MapVariables read(MatchboxEngine engine, String fml, String groupName) throws MapNotUsedException {
        if (groupName == null) {
            throw new MapNotUsedException("The group that holds the expression was not given.", null);
        }
        StructureMap map;
        try {
            map = engine.parseMapR6(fml);
        } catch (FHIRException | IOException refused) {
            throw new MapNotUsedException(
                    "The map does not parse: "
                            + Objects.requireNonNullElse(refused.getMessage(), "the FML parser rejected it."),
                    refused);
        }
        MapImports imports = new MapImports(engine.getContext(), map);
        for (StructureMap candidate : imports.all()) {
            for (StructureMapGroupComponent group : candidate.getGroupList()) {
                if (groupName.equals(group.getName())) {
                    return new MapVariables(engine, map, imports, new MapRules.GroupOf(candidate, group));
                }
            }
        }
        throw new MapNotUsedException("The map has no group " + groupName + ".", null);
    }

    /** The names of the variables the group can use. */
    Set<String> names() {
        return names.keySet();
    }

    /**
     * Follows the rules of the map on the data. When the expression is written as such in the group, only what the
     * variables hold there counts; otherwise, all they hold in the group.
     */
    void follow(ExpressionNode expression, Element input) throws MapNotUsedException {
        Recorder recorder = new Recorder();
        MapRules rules = new MapRules(engine, map, imports, recorder);
        recorder.written.addAll(written(expression, rules));
        try {
            rules.follow(input);
            if (!recorder.reached && isUncalled()) {
                rules.followUncalled(declared, input);
            }
        } catch (MapRules.TooLongException tooLong) {
            proposals.clear();
            throw new MapNotUsedException("Following its rules on this data file took too long.", tooLong);
        }
        rules.constants(declared.map()).forEach(this::propose);
    }

    /** The values a variable can have, once the rules have been followed. */
    List<FhirPathVariables.Bound> candidates(String name) {
        Proposals proposed = proposals.get(name);
        return proposed == null ? List.of() : List.copyOf(proposed.values.values());
    }

    /** What to tell the caller of a variable that has several candidates, or none. */
    UnboundVariable unbound(String name) {
        List<UnboundVariable.Candidate> candidates =
                candidates(name).stream().map(MapVariables::candidate).toList();
        return new UnboundVariable(name, candidates, candidates.isEmpty() ? reason(name) : null);
    }

    private UnboundVariable.Reason reason(String name) {
        if (!names.containsKey(name)) {
            return UnboundVariable.Reason.NOT_IN_GROUP;
        }
        Proposals proposed = proposals.get(name);
        boolean produced = !names.get(name) || proposed != null && proposed.produced;
        return produced ? UnboundVariable.Reason.PRODUCED_BY_MAP : UnboundVariable.Reason.NO_ELEMENT;
    }

    /** How to give the variables candidates by a change in the map, or {@code null}. */
    String suggestion() {
        if (!isUncalled()) {
            return null;
        }
        return group.getInputList().stream()
                .filter(input -> MapRules.isSource(input) && !input.hasType())
                .map(StructureMapGroupInputComponent::getName)
                .findFirst()
                .map(source -> "No group of the map calls " + group.getName() + ", and its source input " + source
                        + " has no type. Write its type in the map, for example `source " + source
                        + " : Patient`, to get the elements of the data file.")
                .orElse(null);
    }

    // ---- the text of the map -----------------------------------------------------

    private void define(String name, boolean fromData) {
        if (name != null && !GENERATED_NAME.equals(name)) {
            names.merge(name, fromData, Boolean::logicalOr);
        }
    }

    private static boolean readsTheData(StructureMapGroupRuleTargetComponent target) {
        return target.getTransform() == StructureMapTransformVS.EVALUATE
                || target.getTransform() == StructureMapTransformVS.COPY;
    }

    // Whether only its own rules could call the group. The first one is given the input resource
    private boolean isUncalled() {
        if (group == map.getGroupList().get(0)) {
            return false;
        }
        Set<String> called = new HashSet<>();
        for (StructureMap candidate : imports.all()) {
            for (StructureMapGroupComponent other : candidate.getGroupList()) {
                if (other != group) {
                    called.add(other.getExtends());
                    rules(other, rule -> rule.getDependentList().forEach(call -> called.add(call.getName())));
                }
            }
        }
        return !called.contains(group.getName());
    }

    // The texts of the group's expressions that are the one given
    private Set<String> written(ExpressionNode expression, MapRules parser) {
        String wanted = canonical(expression);
        Set<String> written = new HashSet<>();
        Consumer<String> compare = text -> {
            try {
                if (text != null && wanted.equals(canonical(parser.parse(text)))) {
                    written.add(text);
                }
            } catch (RuntimeException unreadable) {
                // An imported map only has the text of its expressions: one that cannot be read again is not this one
                return;
            }
        };
        rules(group, rule -> {
            for (StructureMapGroupRuleSourceComponent source : rule.getSourceList()) {
                compare.accept(source.getCondition());
                compare.accept(source.getCheck());
                compare.accept(source.getLogMessage());
                compare.accept(source.getDefaultValue());
                if ("@search".equals(source.getContext())) {
                    compare.accept(source.getElementName());
                }
            }
            for (StructureMapGroupRuleTargetComponent target : rule.getTargetList()) {
                if (target.getTransform() == StructureMapTransformVS.EVALUATE && target.hasParameter()) {
                    compare.accept(MapRules.expression(target));
                }
            }
        });
        return written;
    }

    // The engine keeps an expression of a map without the parentheses around it
    private static String canonical(ExpressionNode expression) {
        ExpressionNode node = expression;
        while (node.getKind() == ExpressionNode.Kind.Group && node.getInner() == null && node.getOperation() == null) {
            node = node.getGroup();
        }
        return node.toString();
    }

    private static void rules(StructureMapGroupComponent group, Consumer<StructureMapGroupRuleComponent> visitor) {
        rules(group.getRuleList(), visitor);
    }

    private static void rules(
            List<StructureMapGroupRuleComponent> rules, Consumer<StructureMapGroupRuleComponent> visitor) {
        for (StructureMapGroupRuleComponent rule : rules) {
            visitor.accept(rule);
            rules(rule.getRuleList(), visitor);
        }
    }

    // ---- what the variables hold -------------------------------------------------

    private static final class Proposals {
        // By path, or by type and text for a value the map computes: the same one twice is one candidate
        private final Map<String, FhirPathVariables.Bound> values = new LinkedHashMap<>();
        private boolean produced;
    }

    private final class Recorder implements MapRules.Listener {
        private final Set<String> written = new HashSet<>();
        private boolean reached;

        @Override
        public void holds(StructureMapGroupComponent in, String variable, MapRules.Held held) {
            if (in == group) {
                reached = true;
                if (written.isEmpty()) {
                    propose(variable, held);
                }
            }
        }

        @Override
        public void evaluates(StructureMapGroupComponent in, String expression, MapRules.Scope scope) {
            if (in == group && written.contains(expression)) {
                for (String name : names.keySet()) {
                    propose(name, scope.get(name));
                }
            }
        }
    }

    private void propose(String name, MapRules.Held held) {
        if (held == null || held == MapRules.Held.NOT_CALLED) {
            return;
        }
        Proposals proposed = proposals.computeIfAbsent(name, key -> new Proposals());
        if (!held.known()) {
            proposed.produced = true;
            return;
        }
        Base value = held.value();
        String path = value instanceof Element element ? element.getPath() : null;
        if (path != null) {
            proposed.values.putIfAbsent(path, new FhirPathVariables.Bound(value, path));
        } else if (value.isPrimitive() && value.primitiveValue() != null) {
            proposed.values.putIfAbsent(
                    value.fhirType() + "|" + value.primitiveValue(), new FhirPathVariables.Bound(value, null));
        } else {
            // A whole value the map computes has no path to choose it by
            proposed.produced = true;
        }
    }

    private static UnboundVariable.Candidate candidate(FhirPathVariables.Bound bound) {
        if (bound.value() instanceof Element element && bound.path() != null) {
            return new UnboundVariable.Candidate(ElementLabel.of(element), element.fhirType(), bound.path(), null);
        }
        String text = bound.value().primitiveValue();
        String type = bound.value().fhirType();
        // One of the types the caller can give a text
        return new UnboundVariable.Candidate(
                text, VariableType.of(type).orElse(VariableType.STRING).code(), null, text);
    }
}
