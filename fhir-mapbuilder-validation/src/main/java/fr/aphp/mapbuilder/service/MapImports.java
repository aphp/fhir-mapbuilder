package fr.aphp.mapbuilder.service;

import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.hl7.fhir.model.core.StructureDefinition;
import org.hl7.fhir.model.core.UriType;
import org.hl7.fhir.model.fml.StructureMap;
import org.hl7.fhir.model.fml.StructureMap.StructureMapStructureComponent;
import org.hl7.fhir.services.context.IWorkerContext;

/** The maps a map imports and the types it names, as the engine knows them. */
final class MapImports {

    private final IWorkerContext context;
    // As it was just read: the engine may hold an older version of it, that a map it imports would import back
    private final StructureMap root;
    private final Map<StructureMap, List<StructureMap>> resolved = new IdentityHashMap<>();

    MapImports(IWorkerContext context, StructureMap root) {
        this.context = context;
        this.root = root;
    }

    /** The root map, then all those it imports, directly or not. */
    List<StructureMap> all() {
        List<StructureMap> all = new ArrayList<>();
        all.add(root);
        for (int i = 0; i < all.size(); i++) {
            for (StructureMap imported : withImports(all.get(i))) {
                add(all, imported);
            }
        }
        return all;
    }

    /** The map itself, then those it imports. An import the engine does not have is left out. */
    List<StructureMap> withImports(StructureMap map) {
        return resolved.computeIfAbsent(map, this::resolve);
    }

    private List<StructureMap> resolve(StructureMap map) {
        List<StructureMap> maps = new ArrayList<>();
        maps.add(map);
        for (UriType imported : map.getImportList()) {
            String url = imported.getValue();
            int star = url.indexOf('*');
            if (star < 0) {
                add(maps, url.equals(root.getUrl()) ? root : context.fetchResource(StructureMap.class, url));
                continue;
            }
            List<StructureMap> known = new ArrayList<>(context.fetchResourcesByType(StructureMap.class));
            known.add(root);
            for (StructureMap candidate : known) {
                String name = candidate.getUrl();
                if (name != null
                        && name.length() > url.length()
                        && name.startsWith(url.substring(0, star))
                        && name.endsWith(url.substring(star + 1))) {
                    add(maps, candidate);
                }
            }
        }
        return maps;
    }

    private void add(List<StructureMap> maps, StructureMap found) {
        StructureMap imported = found != null && Objects.equals(found.getUrl(), root.getUrl()) ? root : found;
        if (imported != null && maps.stream().noneMatch(map -> Objects.equals(imported.getUrl(), map.getUrl()))) {
            maps.add(imported);
        }
    }

    /** The names an element of this type may have: the one written in the map, and those of its definition. */
    Set<String> typeNames(StructureMap map, String written) {
        Set<String> names = new LinkedHashSet<>();
        names.add(written);
        String url = map.getStructureList().stream()
                .filter(structure -> written.equals(structure.getAlias()))
                .map(StructureMapStructureComponent::getUrl)
                .findFirst()
                .orElse(written);
        StructureDefinition definition =
                url.contains(":") ? context.fetchResource(StructureDefinition.class, url) : null;
        if (definition != null && definition.hasType()) {
            names.add(definition.getType());
            names.add(definition.getTypeTail());
        }
        return names;
    }
}
