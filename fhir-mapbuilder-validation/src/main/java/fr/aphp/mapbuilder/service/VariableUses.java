package fr.aphp.mapbuilder.service;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.hl7.fhir.services.fhirpath.ExpressionNode;
import org.hl7.fhir.services.fhirpath.FHIRPathUtilityClasses.FHIRConstant;

/**
 * Where a FHIRPath expression uses variables: {@code %name}, and a name the map defines written without its {@code %}
 * at the start of a path, which the engine reads as a variable too (#382).
 */
final class VariableUses {

    // Of a name that is not an identifier: %`a b`
    static final String DELIMITERS = "`'\"";

    private static final Set<ExpressionNode.Function> TYPE_FUNCTIONS =
            Set.of(ExpressionNode.Function.Is, ExpressionNode.Function.As, ExpressionNode.Function.OfType);

    /**
     * @param onInput whether the name is read on the input resource; otherwise it is in the argument of a function
     *     that goes through other elements, such as {@code name.where(use = 'x')}
     */
    private record Bare(ExpressionNode node, boolean onInput) {}

    private final Set<String> mapNames;
    private final Set<String> defined = new LinkedHashSet<>();
    private final Set<String> all = new LinkedHashSet<>();
    private final List<Bare> bare = new ArrayList<>();

    private VariableUses(Set<String> mapNames) {
        this.mapNames = mapNames;
    }

    /** The uses, in the order of the text. {@code mapNames} are the names read as variables without a {@code %}. */
    static VariableUses of(ExpressionNode expression, Set<String> mapNames) {
        VariableUses uses = new VariableUses(mapNames);
        uses.visit(expression, true, true);
        // Those the expression defines with defineVariable('name', ...)
        uses.all.removeIf(name -> uses.defined.contains(name) && !uses.isBare(name));
        return uses;
    }

    /** All the variables. */
    Set<String> names() {
        return all;
    }

    /** Whether the name is used without its {@code %}. */
    boolean isBare(String name) {
        return bare.stream().anyMatch(use -> use.node().getName().equals(name));
    }

    /**
     * Turns the names without a {@code %} into the constant {@code %<prefix><name>}, in the expression itself: the
     * validator's engine does not look for variables under a plain name. In the argument of a function, a field of the
     * element comes first, as in a map.
     */
    void makeExplicit(String prefix) {
        for (Bare use : bare) {
            ExpressionNode node = use.node();
            FHIRConstant constant = new FHIRConstant("%" + prefix + node.getName());
            if (use.onInput()) {
                node.setKind(ExpressionNode.Kind.Constant);
                node.setConstant(constant);
                continue;
            }
            ExpressionNode field = copyOf(node, ExpressionNode.Kind.Name);
            field.setName(node.getName());
            ExpressionNode variable = copyOf(node, ExpressionNode.Kind.Constant);
            variable.setConstant(constant);
            node.setKind(ExpressionNode.Kind.Function);
            node.setName("coalesce");
            node.setFunction(ExpressionNode.Function.Coalesce);
            node.getParameters().add(field);
            node.getParameters().add(variable);
        }
        bare.clear();
    }

    private static ExpressionNode copyOf(ExpressionNode node, ExpressionNode.Kind kind) {
        ExpressionNode copy = new ExpressionNode(0);
        copy.setKind(kind);
        copy.setStart(node.getStart());
        copy.setEnd(node.getEnd());
        return copy;
    }

    // `entry`: the start of a path, not what follows a dot. An operand after an operator starts a path too, except the
    // type after `is` and `as`
    private void visit(ExpressionNode expression, boolean entry, boolean onInput) {
        boolean type = false;
        boolean start = entry;
        for (ExpressionNode node = expression; node != null; node = node.getOpNext()) {
            if (!type) {
                operand(node, start, onInput);
            }
            type = node.getOperation() == ExpressionNode.Operation.Is
                    || node.getOperation() == ExpressionNode.Operation.As;
            start = true;
        }
    }

    private void operand(ExpressionNode node, boolean entry, boolean onInput) {
        switch (node.getKind()) {
            case Constant -> constant(node);
            case Name -> {
                if (entry && mapNames.contains(node.getName())) {
                    bare.add(new Bare(node, onInput));
                    all.add(node.getName());
                }
            }
            case Function -> function(node, entry && onInput);
            case Group -> visit(node.getGroup(), entry, onInput);
            default -> {
                // A sign: its operand is the next node
            }
        }
        if (node.getInner() != null) {
            visit(node.getInner(), false, onInput);
        }
    }

    private void constant(ExpressionNode node) {
        if (node.getConstant() instanceof FHIRConstant constant
                && constant.getValue().startsWith("%")) {
            all.add(unquoted(constant.getValue().substring(1)));
        }
    }

    private void function(ExpressionNode node, boolean onInput) {
        List<ExpressionNode> parameters = node.getParameters() == null ? List.of() : node.getParameters();
        if (node.getFunction() == ExpressionNode.Function.DefineVariable
                && !parameters.isEmpty()
                && parameters.get(0).getConstant() != null) {
            defined.add(parameters.get(0).getConstant().primitiveValue());
        }
        if (!TYPE_FUNCTIONS.contains(node.getFunction())) {
            parameters.forEach(parameter -> visit(parameter, true, onInput));
        }
    }

    private static String unquoted(String name) {
        boolean quoted = name.length() > 1 && DELIMITERS.indexOf(name.charAt(0)) >= 0;
        return quoted ? name.substring(1, name.length() - 1) : name;
    }
}
