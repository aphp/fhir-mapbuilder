# Reference corpus

Les StructureMaps et les entrées des IG d'AP-HP, avec les sorties capturées sur une version connue du moteur. Il sert à vérifier qu'un changement de moteur ou de plateforme n'introduit pas de **wrong result** (voir le terme dans `CONTEXT.md`). Il protège les deux migrations de la carte #245 : Spring Boot 4.1 et Java 17 (#247), puis matchbox-engine 5.0 (#248).

## Contenu

| Élément | Rôle |
|---|---|
| `cases.json` | Les cas : le paquet IG à charger, la map et les données de chaque cas. Un cas peut porter `knownBug`, le lien vers l'analyse d'un bug que ses sorties figent tel quel : en cas d'écart, le test rappelle ce lien. |
| `packages/` | Les paquets des deux IG, copiés. |
| `maps/`, `inputs/` | Les maps et les entrées, copiées des IG ou dérivées. |
| `expected/<cas>/` | Les sorties attendues, une par fichier. |
| `PROVENANCE.md` | D'où vient chaque fichier : dépôt, commit, chemin, licence, empreinte des paquets. |
| `NORMALISATION.md` | La liste fermée des normalisations appliquées avant la comparaison. |

## Ce que fait le test

`ReferenceCorpusTest` (dans `fr.aphp.mapbuilder.corpus`) charge le contexte Spring complet et passe par MockMvc, avec le filtre du token d'API actif. C'est un test paramétré : un cas JUnit par entrée de `cases.json`, nommé par son `id`. Pour chaque cas, il appelle :

1. `/api/matchbox/resetAndLoadEngine` avec le paquet de l'IG, seulement si le moteur ne l'a pas déjà (voir « Un moteur par paquet ») ;
2. `/api/matchbox/parse` avec la map ;
3. `/api/matchbox/validate` avec la map, les données et un output folder sous `target/reference-corpus-output/<cas>/`.

Il capture le statut, le type de contenu et le corps de chaque réponse (`reset.json`, `parse.json`, `validate.json`), puis les fichiers de l'output folder (`output-params.log`, `output-result.json`, `output-qa.json`, `output-result-report.json`). Après normalisation, il les compare avec `expected/<cas>/`. **Tout écart fait échouer le build**, sans seuil ni tolérance. Un fichier en trop ou en moins est aussi un écart.

## Un moteur par paquet

Les cas d'un même paquet se suivent sur le même moteur : le recharger prend une dizaine de secondes, un cas moins d'une seconde en général. Une map enregistrée par un cas reste donc visible pour les suivants, ce qui pourrait masquer un import absent du paquet. Pour jouer un cas sur un moteur neuf, ajouter `-Dreference-corpus.case=<id>`.

## Dépendances des IG

Le serveur résout les dépendances des paquets (ADR 0009). Le test lui donne un cache de paquets propre au corpus, `~/.fhir/reference-corpus-packages`, distinct de `~/.fhir/packages` :
- `aphp.fhir.fr.edsh` y est installé sous `#dev` à partir de `packages/aphp.fhir.fr.edsh.tgz`, car `aphp.fhir.fr.dm` le demande en `dev` ;
- les dépendances publiques sont téléchargées depuis packages.fhir.org au premier lancement. **Le premier lancement a donc besoin du réseau.**

En CI, ce cache est conservé par `actions/cache` dans les jobs `test-java` et `test-java-windows`. La clé suit l'empreinte des paquets copiés, dont les manifestes fixent les versions des dépendances.

## Régénérer les sorties attendues

Une régénération ne se fait que **volontairement**, quand un écart est compris et accepté (correction d'un bug, changement de moteur revu) :

```shell
cd fhir-mapbuilder-validation
mvn test -Dtest=ReferenceCorpusTest -Dreference-corpus.update=true
```

Le test réécrit alors `expected/` au lieu de comparer. **Le diff de `expected/` se relit dans la PR**, cas par cas, et la PR dit pourquoi chaque écart est accepté. Le changelog de la migration Matchbox 5 listera les écarts acceptés.

Pour un seul cas, ajouter `-Dreference-corpus.case=<id>`, en comparaison comme en régénération.

Les sorties ne dépendent pas du JDK (17 ou plus) ni de son charset par défaut : Surefire lance les tests en UTF-8, comme l'extension lance le jar (#297). Elles ne dépendent pas non plus de la langue de la machine : le validateur contrôle les libellés des codes (`display`) dans cette langue, donc Surefire la fixe à `en-US` (#375). Un écart qui n'apparaît que sur un JDK ou un OS est donc un vrai écart.

Ajouter un cas : ajouter la map et les données (avec leur ligne dans `PROVENANCE.md`), une entrée dans `cases.json`, puis régénérer.

## Fins de ligne

`.gitattributes` marque ce dossier `-text` : Git n'y convertit jamais les fins de ligne. Les fichiers sont donc identiques octet pour octet sous Windows et sous Linux, et le log des paramètres, qui recopie la map et les données, aussi.

## Durée

L'essentiel du temps va aux deux chargements du moteur, un par paquet, et non aux cas.
