# Normalisation des sorties du reference corpus

Avant la comparaison avec `expected/`, `ReferenceCorpusTest` applique à chaque sortie la liste ci-dessous, et seulement elle. Le code est dans `CorpusNormalisation`.

**La liste est fermée.** On n'y ajoute une règle que pour une valeur qui se révèle **volatile**, c'est-à-dire qui change d'une exécution à l'autre ou d'une machine à l'autre à entrée égale. On ne l'ajoute **jamais pour faire taire un écart** entre deux versions du moteur ou de la plateforme : un tel écart est précisément ce que le corpus doit montrer. Toute modification de cette liste se relit dans la PR, avec la preuve de la volatilité.

## Règles

1. **Fins de ligne.** `CRLF` devient `LF` dans toutes les sorties. Le moteur et Java écrivent les fins de ligne de la plateforme, ce qui n'est pas un résultat de la map : un même run donnerait des octets différents sous Windows et sous Linux. Les entrées, elles, sont identiques sur tous les OS (voir `README.md`, « Fins de ligne »), donc cette règle ne masque aucun écart de contenu.
2. **Chemins absolus.** Le dossier du corpus devient `<corpus>` et l'output folder devient `<output>`, sous leurs trois formes : chemin natif, chemin avec `/`, et chemin échappé en JSON (`\\`). Ces chemins dépendent de la machine. Dans la réponse de `/validate`, le chemin d'un fichier de l'output folder est aussi écrit avec des `/` (`<output>/<cas>/output-result.json`), car son séparateur dépend de l'OS.
3. **UUID.** Toute valeur au format UUID devient `<uuid-n>`, numérotée dans l'ordre de première apparition dans le document. Les maps génèrent des identifiants avec `uuid()`. La numérotation garde les liens : une référence à une ressource générée pointe toujours sur le même `<uuid-n>`. Quand le document contient des constats de validation, la numérotation se fait après leur tri (règle 6) : sinon elle garderait la trace de l'ordre donné par le validateur.
4. **Horodatages écrits à l'exécution.** `Bundle.timestamp` (la fonction `now()` des maps) et `meta.lastUpdated` deviennent `<timestamp>`.
5. **Préfixe horaire des fichiers de l'output folder.** `yyyy_MM_dd_HH_mm_ss_params.log` devient `output-params.log`, et de même pour `result.json`, `qa.json` et `result-report.json`. La règle vaut aussi pour les chemins de ces fichiers dans la réponse de `/validate`.
6. **Ordre des constats de validation.** Les constats de `qa.json`, de `result-report.json` et des deux rapports de la réponse de `/validate` sont triés par sévérité (FATAL, ERROR, WARNING, INFORMATION), puis par chemin (`location`), puis par texte (`message`), puis par le reste du constat, sans tenir compte des UUID qu'ils citent. La liste `sliceInfo` d'un constat, qui détaille les slices essayées, est triée de la même façon : deux exécutions de `q2fsl` sur le même moteur l'ont donnée dans deux ordres différents (#375). Le validateur ne garantit pas leur ordre.
7. **Forme canonique du JSON.** Les sorties JSON (corps des réponses, `result.json`, `qa.json`, `result-report.json`) sont comparées sous une forme canonique : clés triées, indentation de deux espaces, une fin de ligne finale. Le corps d'une réponse en texte reste du texte.

## Ce qui n'est pas normalisé

Tout le reste est comparé tel quel, en particulier :
- les textes du moteur : messages d'erreur, texte des constats ;
- le statut HTTP et le type de contenu complet, `charset` compris : c'est un détail de sérialisation que Spring Boot 4 et Jackson 3 peuvent changer ;
- la liste `loaded` et `missing` de `/resetAndLoadEngine` ;
- le log des paramètres : la map telle que le moteur la réécrit, et les données.
