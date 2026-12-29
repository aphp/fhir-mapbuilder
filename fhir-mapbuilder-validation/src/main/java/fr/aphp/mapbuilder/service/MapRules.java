package fr.aphp.mapbuilder.service;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import ch.ahdis.matchbox.mappinglanguage.MatchboxFHIRPathHostServices;
import ch.ahdis.matchbox.mappinglanguage.MatchboxStructureMapUtilities;
import ch.ahdis.matchbox.mappinglanguage.TransformSupportServices;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.hl7.fhir.model.Base;
import org.hl7.fhir.model.core.BooleanType;
import org.hl7.fhir.model.core.DataType;
import org.hl7.fhir.model.core.IdType;
import org.hl7.fhir.model.core.StringType;
import org.hl7.fhir.model.fml.StructureMap;
import org.hl7.fhir.model.fml.StructureMap.StructureMapConstComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupInputComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupRuleComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupRuleDependentComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupRuleSourceComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupRuleTargetComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapGroupRuleTargetParameterComponent;
import org.hl7.fhir.model.fml.StructureMap.StructureMapInputModeVS;
import org.hl7.fhir.model.fml.StructureMap.StructureMapTransformVS;
import org.hl7.fhir.services.elementmodel.Element;
import org.hl7.fhir.services.fhirpath.ExpressionNode;
import org.hl7.fhir.services.fhirpath.FHIRPathEngine;
import org.hl7.fhir.services.fml.StructureMapTools;
import org.hl7.fhir.services.fml.VariableMode;
import org.hl7.fhir.services.fml.Variables;
import org.hl7.fhir.utilities.ExecutionLimits;

/**
 * Follows the rules of a map on the input resource, source side only: it creates nothing, and tells a {@link Listener}
 * what the variables hold on the way (#382). A value the map would make is {@link Held#PRODUCED}: known to exist, not
 * known.
 *
 * <p>To check again at each upgrade of matchbox-engine: the order of the operations copies what {@code executeRule} and
 * {@code processSource} of {@code StructureMapTools} do (core 7.0.11). Where the engine would stop the transformation,
 * such as on a missing variable, this goes on with what it knows: the author may be looking for that very error.
 */
final class MapRules {

    /** What a variable holds: a value, or the reason why it is not known. */
    record Held(Base value) {
        /** A value the map makes. */
        static final Held PRODUCED = new Held(null);
        /** The input of a group nothing calls, when it has no type. */
        static final Held NOT_CALLED = new Held(null);

        boolean known() {
            return value != null;
        }
    }

    /** The variables a rule sees. As in the engine, a source and a target variable may have the same name. */
    static final class Scope {
        private final Map<String, Held> sources = new LinkedHashMap<>();
        private final Map<String, Held> targets = new LinkedHashMap<>();

        private Scope copy() {
            Scope copy = new Scope();
            copy.sources.putAll(sources);
            copy.targets.putAll(targets);
            return copy;
        }

        private Scope withSource(String name, Held held) {
            Scope copy = copy();
            if (name != null) {
                copy.sources.put(name, held);
            }
            return copy;
        }

        /** What an expression reads under this name, or null. */
        Held get(String name) {
            Held source = sources.get(name);
            return source != null ? source : targets.get(name);
        }
    }

    /** What happens in the groups, in the order the engine runs them. */
    interface Listener {
        /** A variable of the group now holds this. */
        void holds(StructureMapGroupComponent group, String variable, Held held);

        /** An expression of the group is about to be evaluated with these variables. */
        void evaluates(StructureMapGroupComponent group, String expression, Scope scope);
    }

    /** The rules did not end in a reasonable time. */
    static final class TooLongException extends RuntimeException {
        private static final long serialVersionUID = 1L;
    }

    /** A group, with the map that declares it. */
    record GroupOf(StructureMap map, StructureMapGroupComponent group) {}

    // The server's engine is locked meanwhile, and a user waits. The maps of the reference corpus take under 0.2 s
    private static final long MAX_MILLIS = 10_000;
    private static final int MAX_DEPTH = 500;
    private static final long MAX_RULES = 200_000;

    private final StructureMap map;
    private final MapImports imports;
    private final FHIRPathEngine fhirPath;
    private final Listener listener;
    private final ExecutionLimits limits = new ExecutionLimits(
            MAX_MILLIS,
            MAX_DEPTH,
            ExecutionLimits.DEFAULT_MAX_ITEMS,
            ExecutionLimits.DEFAULT_MAX_STRING_LENGTH,
            MAX_RULES);
    private final Map<String, ExpressionNode> parsed = new HashMap<>();
    private final Map<StructureMap, Map<String, Held>> constants = new IdentityHashMap<>();

    MapRules(MatchboxEngine engine, StructureMap map, MapImports imports, Listener listener) {
        this.map = map;
        this.imports = imports;
        this.listener = listener;
        TransformSupportServices services = new TransformSupportServices(engine.getContext(), new ArrayList<>());
        this.fhirPath = new FHIRPathEngine(engine.getContext());
        this.fhirPath.setHostServices(new MatchboxFHIRPathHostServices(
                new MatchboxStructureMapUtilities(engine.getContext(), services, engine), engine));
        map.getGroupList().forEach(group -> group.getRuleList().forEach(this::keepParsed));
    }

    // The text the parser leaves in the map loses the delimiters of `a b`: what it parsed is kept beside it, as the
    // engine does
    private void keepParsed(StructureMapGroupRuleComponent rule) {
        for (StructureMapGroupRuleSourceComponent source : rule.getSourceList()) {
            keepParsed(source.getCondition(), source.getUserData(StructureMapTools.MAP_WHERE_EXPRESSION));
            keepParsed(source.getCheck(), source.getUserData(StructureMapTools.MAP_WHERE_CHECK));
            keepParsed(source.getLogMessage(), source.getUserData(StructureMapTools.MAP_WHERE_LOG));
        }
        for (StructureMapGroupRuleTargetComponent target : rule.getTargetList()) {
            if (target.getTransform() == StructureMapTransformVS.EVALUATE && target.hasParameter()) {
                keepParsed(expression(target), target.getUserData(StructureMapTools.MAP_EXPRESSION));
            }
        }
        rule.getRuleList().forEach(this::keepParsed);
    }

    private void keepParsed(String text, Object expression) {
        if (text != null && expression instanceof ExpressionNode node) {
            parsed.put(text, node);
        }
    }

    /** The expression of an `evaluate`. */
    static String expression(StructureMapGroupRuleTargetComponent target) {
        int last = target.getParameterList().size() - 1;
        return target.getParameterList().get(last).getValue().primitiveValue();
    }

    /** Runs the first group on the input resource, as a transformation does. */
    void follow(Element input) {
        StructureMapGroupComponent first = map.getGroupList().get(0);
        Scope scope = new Scope();
        for (StructureMapGroupInputComponent parameter : first.getInputList()) {
            bind(scope, parameter, isSource(parameter) ? new Held(input) : Held.PRODUCED);
        }
        run(new GroupOf(map, first), scope);
    }

    /**
     * Runs a group nothing calls, on each element of the data file that has the type of a source input. An input without
     * a type is {@link Held#NOT_CALLED}.
     */
    void followUncalled(GroupOf uncalled, Element input) {
        StructureMapGroupComponent group = uncalled.group();
        boolean ran = false;
        for (StructureMapGroupInputComponent typed : group.getInputList()) {
            if (!isSource(typed) || !typed.hasType()) {
                continue;
            }
            Set<String> types = imports.typeNames(uncalled.map(), typed.getType());
            for (Element element : elements(input)) {
                if (types.contains(element.fhirType())) {
                    run(uncalled, uncalled(group, typed, element));
                    ran = true;
                }
            }
        }
        if (!ran) {
            run(uncalled, uncalled(group, null, null));
        }
    }

    private static Scope uncalled(
            StructureMapGroupComponent group, StructureMapGroupInputComponent typed, Element element) {
        Scope scope = new Scope();
        for (StructureMapGroupInputComponent parameter : group.getInputList()) {
            if (parameter == typed) {
                bind(scope, parameter, new Held(element));
            } else {
                bind(scope, parameter, isSource(parameter) ? Held.NOT_CALLED : Held.PRODUCED);
            }
        }
        return scope;
    }

    /** The element and all it contains. */
    static List<Element> elements(Element root) {
        List<Element> elements = new ArrayList<>();
        elements.add(root);
        for (int i = 0; i < elements.size(); i++) {
            elements.addAll(elements.get(i).getChildList());
        }
        return elements;
    }

    static boolean isSource(StructureMapGroupInputComponent parameter) {
        return parameter.getMode() == StructureMapInputModeVS.SOURCE;
    }

    private static void bind(Scope scope, StructureMapGroupInputComponent parameter, Held held) {
        (isSource(parameter) ? scope.sources : scope.targets).put(parameter.getName(), held);
    }

    // ---- groups and rules --------------------------------------------------------

    private void run(GroupOf called, Scope scope) {
        if (!limits.enter()) {
            throw new TooLongException();
        }
        try {
            for (StructureMapGroupInputComponent parameter : called.group().getInputList()) {
                Held held = scope.get(parameter.getName());
                if (held != null) {
                    listener.holds(called.group(), parameter.getName(), held);
                }
            }
            if (called.group().hasExtends()) {
                GroupOf extended = named(called.map(), called.group().getExtends());
                if (extended != null) {
                    run(extended, scope);
                }
            }
            for (StructureMapGroupRuleComponent rule : called.group().getRuleList()) {
                run(called, rule, scope);
            }
        } finally {
            limits.exit();
        }
    }

    private void run(GroupOf in, StructureMapGroupRuleComponent rule, Scope scope) {
        if (!limits.step() || limits.isOutOfTime()) {
            throw new TooLongException();
        }
        // The engine only handles one source
        StructureMapGroupRuleSourceComponent source = rule.getSourceFirstRep();
        for (Held item : items(in, source, scope)) {
            Scope inner = scope.withSource(source.getVariable(), item);
            if (source.hasVariable()) {
                listener.holds(in.group(), source.getVariable(), item);
            }
            for (StructureMapGroupRuleTargetComponent target : rule.getTargetList()) {
                target(in, target, inner);
            }
            if (rule.hasRule()) {
                for (StructureMapGroupRuleComponent nested : rule.getRuleList()) {
                    run(in, nested, inner);
                }
            } else if (rule.hasDependent()) {
                for (StructureMapGroupRuleDependentComponent call : rule.getDependentList()) {
                    call(in, call, inner);
                }
            } else if (isMappedByType(rule) && item.known()) {
                callByType(in, item);
            }
        }
    }

    // The items of a source, in the engine's order: element, default, type, where, check, log, list mode
    private List<Held> items(GroupOf in, StructureMapGroupRuleSourceComponent source, Scope scope) {
        List<Held> items = new ArrayList<>(selected(in, source, scope));
        if (source.hasType()) {
            items.removeIf(item ->
                    item.known() && !source.getType().equals(item.value().fhirType()));
        }
        if (source.hasCondition()) {
            items.removeIf(item -> !matches(in, source, scope, item));
        }
        for (Held item : items) {
            Scope inner = scope.withSource(source.getVariable(), item);
            if (source.hasCheck()) {
                listener.evaluates(in.group(), source.getCheck(), inner);
            }
            if (source.hasLogMessage()) {
                listener.evaluates(in.group(), source.getLogMessage(), inner);
            }
        }
        if (!source.hasListMode() || items.isEmpty()) {
            return items;
        }
        int last = items.size() - 1;
        return switch (source.getListMode()) {
            case FIRST -> items.subList(0, 1);
            case LAST -> items.subList(last, last + 1);
            case NOTFIRST -> items.subList(1, last + 1);
            case NOTLAST -> items.subList(0, last);
            default -> items;
        };
    }

    private List<Held> selected(GroupOf in, StructureMapGroupRuleSourceComponent source, Scope scope) {
        if ("@search".equals(source.getContext())) {
            listener.evaluates(in.group(), source.getElementName(), scope);
            return List.of(Held.PRODUCED);
        }
        Held context = scope.sources.get(source.getContext());
        if (context == null && scope.targets.get(source.getContext()) == null) {
            context = constants(in.map()).get(source.getContext());
        }
        if (context == null) {
            return List.of(Held.PRODUCED);
        }
        if (!context.known() || !source.hasElement()) {
            return List.of(context);
        }
        List<Base> elements = List.of(context.value());
        for (StringType name : source.getElementList()) {
            List<Base> children = new ArrayList<>();
            for (Base element : elements) {
                for (Base child : element.getChildValues(name.getValue(), false)) {
                    if (child != null) {
                        children.add(child);
                    }
                }
            }
            elements = children;
        }
        if (elements.isEmpty() && source.hasDefaultValue()) {
            return evaluate(in, source.getDefaultValue(), scope, null);
        }
        return elements.stream().map(Held::new).toList();
    }

    // Whether the engine would keep the item. A condition on a value that is not known keeps it: better one candidate
    // too many than a missing one
    private boolean matches(GroupOf in, StructureMapGroupRuleSourceComponent source, Scope scope, Held item) {
        Scope inner = scope.withSource(source.getVariable(), item);
        if (source.hasVariable()) {
            // The condition itself sees every item, the ones it refuses too
            listener.holds(in.group(), source.getVariable(), item);
        }
        listener.evaluates(in.group(), source.getCondition(), inner);
        if (!item.known()) {
            return true;
        }
        try {
            ExpressionNode condition = parse(source.getCondition());
            return readsUnknown(in, condition, inner)
                    || fhirPath.evaluateToBoolean(variables(in, inner), null, null, item.value(), condition);
        } catch (RuntimeException failed) {
            // The engine would stop there
            return false;
        }
    }

    private void target(GroupOf in, StructureMapGroupRuleTargetComponent target, Scope scope) {
        Held held = Held.PRODUCED;
        List<StructureMapGroupRuleTargetParameterComponent> parameters = target.getParameterList();
        if (target.getTransform() == StructureMapTransformVS.EVALUATE && !parameters.isEmpty()) {
            Held focus = parameters.size() == 2
                    ? parameter(in, parameters.get(0).getValue(), scope)
                    : new Held(new BooleanType(false));
            List<Held> values = evaluate(in, expression(target), scope, focus);
            // As in the engine: no value, no variable. It refuses several
            held = values.size() == 1 ? values.get(0) : null;
        } else if (target.getTransform() == StructureMapTransformVS.COPY && !parameters.isEmpty()) {
            held = parameter(in, parameters.get(0).getValue(), scope);
        }
        if (target.hasVariable() && held != null) {
            scope.targets.put(target.getVariable(), held);
            listener.holds(in.group(), target.getVariable(), held);
        }
    }

    private void call(GroupOf in, StructureMapGroupRuleDependentComponent call, Scope scope) {
        GroupOf called = named(in.map(), call.getName());
        if (called == null
                || called.group().getInputList().size()
                        != call.getParameterList().size()) {
            return;
        }
        Scope arguments = new Scope();
        for (int i = 0; i < call.getParameterList().size(); i++) {
            StructureMapGroupInputComponent input =
                    called.group().getInputList().get(i);
            DataType argument = call.getParameterList().get(i).getValue();
            // A source variable is never passed as a target, even under the name of one
            Held held = isSource(input)
                    ? parameter(in, argument, scope)
                    : scope.targets.getOrDefault(argument.primitiveValue(), Held.PRODUCED);
            bind(arguments, input, held);
        }
        run(called, arguments);
    }

    // `src.name -> tgt.name;`: the engine looks for a group for the types of both. The type of the target is not known
    // here, so every group that takes the source is followed
    private void callByType(GroupOf in, Held item) {
        for (StructureMap candidate : imports.withImports(in.map())) {
            boolean found = false;
            for (StructureMapGroupComponent group : candidate.getGroupList()) {
                List<StructureMapGroupInputComponent> inputs = group.getInputList();
                if (group.hasTypeMode()
                        && inputs.size() == 2
                        && isSource(inputs.get(0))
                        && inputs.get(0).hasType()
                        && imports.typeNames(candidate, inputs.get(0).getType())
                                .contains(item.value().fhirType())) {
                    Scope arguments = new Scope();
                    bind(arguments, inputs.get(0), item);
                    bind(arguments, inputs.get(1), Held.PRODUCED);
                    run(new GroupOf(candidate, group), arguments);
                    found = true;
                }
            }
            if (found && candidate == in.map()) {
                return;
            }
        }
    }

    private static boolean isMappedByType(StructureMapGroupRuleComponent rule) {
        return rule.getSourceFirstRep().hasVariable()
                && rule.getTargetList().size() == 1
                && rule.getTargetFirstRep().hasVariable()
                && rule.getTargetFirstRep().getTransform() == StructureMapTransformVS.CREATE
                && !rule.getTargetFirstRep().hasParameter();
    }

    private GroupOf named(StructureMap from, String name) {
        for (StructureMap candidate : imports.withImports(from)) {
            for (StructureMapGroupComponent group : candidate.getGroupList()) {
                if (group.getName().equals(name)) {
                    return new GroupOf(candidate, group);
                }
            }
        }
        return null;
    }

    // ---- values ------------------------------------------------------------------

    private Held parameter(GroupOf in, DataType parameter, Scope scope) {
        if (!(parameter instanceof IdType)) {
            return new Held(parameter);
        }
        Held held = scope.get(parameter.primitiveValue());
        if (held == null) {
            held = constants(in.map()).get(parameter.primitiveValue());
        }
        return held == null ? Held.PRODUCED : held;
    }

    /** The items an expression gives, or one that is not known. */
    private List<Held> evaluate(GroupOf in, String expression, Scope scope, Held focus) {
        listener.evaluates(in.group(), expression, scope);
        if (focus != null && !focus.known()) {
            return List.of(focus);
        }
        try {
            ExpressionNode node = parse(expression);
            if (readsUnknown(in, node, scope)) {
                return List.of(Held.PRODUCED);
            }
            return fhirPath
                    .evaluate(variables(in, scope), null, null, focus == null ? null : focus.value(), node)
                    .stream()
                    .map(Held::new)
                    .toList();
        } catch (RuntimeException failed) {
            return List.of();
        }
    }

    /** An expression of the map. */
    ExpressionNode parse(String expression) {
        return parsed.computeIfAbsent(expression, fhirPath::parse);
    }

    // The engine gives an empty result for a variable it does not know: the condition would be wrong, not unknown
    private boolean readsUnknown(GroupOf in, ExpressionNode expression, Scope scope) {
        Map<String, Held> visible = visible(in, scope);
        return VariableUses.of(expression, visible.keySet()).names().stream()
                .map(visible::get)
                .anyMatch(held -> held != null && !held.known());
    }

    private Variables variables(GroupOf in, Scope scope) {
        Variables variables = new Variables(limits);
        visible(in, scope).forEach((name, held) -> {
            if (held.known()) {
                variables.add(VariableMode.INPUT, name, held.value());
            }
        });
        return variables;
    }

    private Map<String, Held> visible(GroupOf in, Scope scope) {
        Map<String, Held> visible = new HashMap<>(constants(in.map()));
        visible.putAll(scope.targets);
        visible.putAll(scope.sources);
        return visible;
    }

    /** The constants of the map (`let`). They only see one another. */
    Map<String, Held> constants(StructureMap of) {
        Map<String, Held> known = constants.get(of);
        if (known != null) {
            return known;
        }
        Map<String, Held> values = new HashMap<>();
        // Registered first: evaluating one asks for the constants of its map
        constants.put(of, values);
        Set<String> names = of.getConstList().stream()
                .map(StructureMapConstComponent::getName)
                .collect(Collectors.toSet());
        // One that reads a later one waits for the next pass
        for (int pass = 0; pass < names.size(); pass++) {
            for (StructureMapConstComponent constant : of.getConstList()) {
                if (!values.containsKey(constant.getName())) {
                    constant(of, constant, names, values);
                }
            }
        }
        // In a circle, or not one value
        names.forEach(name -> values.putIfAbsent(name, Held.PRODUCED));
        return values;
    }

    private void constant(
            StructureMap of, StructureMapConstComponent constant, Set<String> names, Map<String, Held> values) {
        try {
            ExpressionNode expression = parse(constant.getValue());
            if (VariableUses.of(expression, names).names().stream()
                    .anyMatch(name -> names.contains(name) && !values.containsKey(name))) {
                return;
            }
            Variables others = variables(new GroupOf(of, null), new Scope());
            List<Base> items = fhirPath.evaluate(others, null, null, new BooleanType(false), expression);
            if (items.size() == 1) {
                values.put(constant.getName(), new Held(items.get(0)));
            }
        } catch (RuntimeException failed) {
            values.put(constant.getName(), Held.PRODUCED);
        }
    }
}
