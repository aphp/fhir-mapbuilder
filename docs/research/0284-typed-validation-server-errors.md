# Recherche #284 : typer les erreurs du validation server

## Question

Pour [#284](https://github.com/aphp/fhir-mapbuilder/issues/284) : quand une StructureMap échoue dans le validation server, qu'est-ce que le serveur peut distinguer de façon fiable, et a-t-on la position (ligne/colonne dans le `.fml`) ? On regarde matchbox-engine 4.1.21 (version embarquée, [`pom.xml` L13][repo-pom]), matchbox 5.0 (cible de [#248](https://github.com/aphp/fhir-mapbuilder/issues/248)), le cœur HL7 (`org.hl7.fhir.core`) que chacun embarque, et le code du dépôt sur `origin/main` ([`46c2a44`][repo-main]).

Pas de tag `v5.0.0` sur GitHub à ce jour. La dernière version 5.0 est `v5.0.0-rc6` (18/11/2026), c'est elle qui est analysée ici.

## Résumé

- **Le parse FML est la seule étape qui donne une position.** Les erreurs de syntaxe sont des `FHIRLexer.FHIRLexerException` (sous-classe de `FHIRException`, donc `RuntimeException`). Elles portent un champ `SourceLocation getLocation()` (ligne, colonne, base 1) et un message au format `Error @<ligne>, <colonne>: <texte>`. C'est vrai pour core 6.10.4 (matchbox 4.1.21) et pour core 7.0.6 (matchbox 5.0.0-rc6).
- **La position est celle de la fin du token fautif**, pas son début (le lexer avance `currentLocation` sur la longueur du token avant de lever l'erreur).
- **La transformation ne donne aucune position.** Elle lève des `FHIRException` simples, et le message ne contient souvent que le nom de la règle (`Rule "x": ...`). Un cas particulier lève même un `java.lang.Error` (map introuvable).
- **L'étape "validation" ne fait jamais échouer la requête.** Le serveur sérialise la StructureMap en JSON, la passe au validateur d'instances, puis écrit les `ValidationMessage` dans `<date>_qa.json`, quelle que soit leur sévérité. Leurs ligne/colonne pointent dans ce JSON généré, pas dans le `.fml`.
- **Aujourd'hui le dépôt perd le message du lexer.** `ParsingError("Error during parsing process: ", cause)` ne recopie pas le message de la cause, et `CompilationError` est créée sans cause. Sur une erreur de syntaxe, `/validate` renvoie donc `500 "Unexpected error: Error during compilation process: Error during parsing process: "` et `/parse` renvoie `500 "Unexpected error: Error during parsing process: "`. La position n'apparaît ni dans la réponse ni, pour `/validate`, dans les logs.
- **Tout est renvoyé en HTTP 500 avec un corps `text/plain`.** Le seul moyen de distinguer les cas est le préfixe du message, et le client ne lit que `HTTP <status><body>`.
- **De 4.1.21 à 5.0, rien ne change sur le fond** (même classe d'exception, même format, même `SourceLocation`). Deux choses changent quand même : le package de la classe d'exception, et les cas où le lexer 6.10.4 plantait avec une `StringIndexOutOfBoundsException` sans position (ou ignorait un commentaire non fermé). Ces cas deviennent des erreurs du lexer avec position en 7.0.6.

## Chaîne d'appel actuelle

`MatchBoxController` → `MatchBoxService` → `MatchboxEngine` → `StructureMapUtilities` (copie matchbox, 4.1.21) / `StructureMapTools` (5.0) → `FHIRLexer` (core).

### `GET /api/matchbox/parse` ([controller L80-96][ctl-parse])

| Étape | Appel en amont | Ce qui est levé | Catch du dépôt | Réponse actuelle |
|---|---|---|---|---|
| lecture du fichier | `Files.readString` | `IOException` | `MatchBoxService.parse` [L84-86][svc-parse] → `ParsingError` | `500 "Unexpected error: Error during parsing process: "` |
| parse FML | `engine.parseMap` → `parseMapR5` → `scu.parse(content, "map")` | `FHIRLexerException` (avec position) ou `FHIRException` (`fromCode` d'une énumération, sans position) | idem `ParsingError` | idem : le message du lexer et sa position sont perdus (seul le log `"Parsing error", e` garde la cause) |
| conversion R5→R4, `addCanonicalResource` | `VersionConvertorFactory_40_50`, contexte | `FHIRException` / autres `RuntimeException` | idem `ParsingError` | idem |
| `source` absent | — | — | Spring | `400` |

### `GET /api/matchbox/validate` ([controller L33-78][ctl-validate])

| Étape | Appel en amont | Ce qui est levé | Catch du dépôt | Réponse actuelle |
|---|---|---|---|---|
| `setPaths` | `FileUtils` | `IOException` | `catch (Exception)` du controller | `500 "Unexpected error during validation. See the validation server logs."` |
| compile = `parse` | comme ci-dessus | `ParsingError` qui encapsule le lexer | `compile` [L56-71][svc-compile] → `new CompilationError("Error during compilation process: " + e.getMessage())`, **sans cause** | `500 "Unexpected error: Error during compilation process: Error during parsing process: "` |
| `source` null | — | `parse` renvoie `null` | `Optional.orElseGet` | `500 "StructureMap is null!"` |
| validate | `engine.getValidator(JSON).validate(...)` puis `filterValidationMessages` | les erreurs de la map sont des `ValidationMessage`, pas des exceptions. Seule une panne du validateur lève une exception | `validate` [L90-109][svc-validate] → `ValidationError` au message fixe | les messages, même `ERROR`, vont dans `<date>_qa.json` et la requête continue. Si le validateur plante : `500 "Error during validation: Error during validation process inside method doValidation"` |
| transform | `engine.transform(data, true, url, true)` | `FHIRException` (règles), `IOException`, `java.lang.Error` (map introuvable) | `transform` [L112-131][svc-transform] → `TransformationError("... doTransformation " + exception)` (`toString()` de la cause, donc classe et message) | `500 "Error during transformation: Error during transformation process inside method doTransformation org.hl7.fhir.exceptions.FHIRException: Rule \"x\": ..."`. Un `java.lang.Error` n'est attrapé par aucun `catch (Exception)` et part dans la page d'erreur par défaut de Spring |
| succès | — | — | — | `200 "Validation and transformation are OK"` |

Les erreurs viennent toutes de [`createErrorResponse`][ctl-create] (`500`, `text/plain`). Côté extension, [`ValidationServer.ts` L176-182][ts-call] transforme tout statut non 2xx en `fail("HTTP <status><body>")`. Le test [`validate_keepsTheFmlCompilationMessage...`][ctl-test] vérifie que le message est conservé, mais avec un `CompilationError` simulé. Avec le vrai service, le texte du lexer n'arrive jamais jusque-là. Cette conclusion vient de la lecture du code et de la sémantique de `Throwable(String, Throwable)`. Elle n'a pas été vérifiée à l'exécution.

## Erreurs levées en amont, par étape

### 1. Parse FML

- **Classe :** `FHIRLexer.FHIRLexerException extends FHIRException extends RuntimeException`. C'est une classe interne non statique du lexer.
  - core 6.10.4 : `org.hl7.fhir.r5.fhirpath.FHIRLexer$FHIRLexerException` ([L15-37][c6-lex-exc]) ; `FHIRException` ([L34][c6-fhirexc]).
  - core 7.0.6, utilisé par matchbox 5 : `org.hl7.fhir.services.fhirpath.FHIRLexer$FHIRLexerException` ([L17-35][c7-svc-lex]). La copie `org.hl7.fhir.r5.fhirpath` existe toujours ([L16-35][c7-r5-lex]), mais `StructureMapTools` de matchbox 5 importe celle de `services` ([L57-58][m5-smt-imports]).
- **Message :** `"Error @" + location + ": " + msg` ([6.10.4 L135-141][c6-lex-err], [7.0.6 L136-141][c7-svc-err]), avec `SourceLocation.toString()` = `"<ligne>, <colonne>"` ([L24-26][c6-srcloc]). Par exemple `Error @3, 12: Found "x" expecting "="`.
- **Position :** oui. `getLocation()` renvoie un `SourceLocation(line, column)`, base 1 ([L56][c6-lex-ctor]). Elle correspond à la position *après* le token courant : `next()` fait `currentLocation.incColumn(cursor - currentStart)` ([L285][c6-lex-inc]) et `error()` utilise `currentLocation`, pas `currentStartLocation`. Le nom de source passé (`"map"`) n'apparaît pas dans le message.
- **Points d'entrée :** `parse(text, "map")` dans [`StructureMapUtilities` 4.1.21 L926-1006][m4-smu-parse] et [`StructureMapTools` 5.0.0-rc6 L267-][m5-smt-parse]. Toutes les erreurs de grammaire passent par `lexer.error(...)`, y compris les expressions FHIRPath, qui sont parsées avec le même lexer ([`fpe.parse(lexer)` L903][m4-smu-fpe]).
- **Exceptions sans position pendant le parse :** les `fromCode` des énumérations (`PublicationStatus`, `StructureMapInputMode`, `StructureMapSourceListMode`, `StructureMapTransform`, [L957, 1251, 1261, 1478, 1542][m4-smu-fromcode]) lèvent une `FHIRException` simple (`Unknown ... code`). Elle n'a ni position ni préfixe `Error @`.
- **Appel matchbox :** `parseMap` → `parseMapR5` → conversion R4 ([4.1.21 L1025-1051][m4-parsemap]), et `parseMap` → `parseMapR6` → conversion R4 ([5.0.0-rc6 L1100-1138][m5-parsemap]). Il n'y a pas de catch : l'exception remonte telle quelle.

### 2. Compile / validation de la StructureMap

- Il n'y a pas d'étape "compile" distincte en amont. Le `compile` du dépôt n'est qu'un `parse` suivi de l'écriture d'un log.
- La validation, c'est `InstanceValidator.validate` sur le JSON de la map. Le validateur renvoie des `ValidationMessage` (sévérité, message, `line`, `col`, `location` FHIRPath, [L539-547][c6-vm]), filtrés par [`filterValidationMessages`][m4-filter]. Ligne et colonne y désignent le JSON sérialisé par `new JsonParser().composeString(...)`, pas le `.fml`. Le JSON est compact, donc la ligne vaut probablement toujours 1 (déduit, non vérifié). Le `location` FHIRPath (`StructureMap.group[0].rule[2]...`) est en revanche exploitable.

### 3. Transformation

- **Classe :** `FHIRException` simple, levée par `StructureMapUtilities`/`StructureMapTools` (exemples dans 4.1.21 : [`Unknown input variable` L2042][m4-smu-2042], [`Check condition failed` L2096][m4-smu-2096], [`Error setting ...` L2176][m4-smu-2176]) et par `MatchboxStructureMapUtilities` (translate, [L106-200][m4-msmu]). Il y a aussi `DefinitionException` (sous-classe de `FHIRException`).
- **Message :** texte libre. Il contient souvent `Rule "<nom>"` ou `rule <id>`, et parfois l'URL de la map. Les noms de règles sans nom explicite sont générés à partir de l'élément source ([L1393-1398][m4-smu-rulename]). Le nom n'est donc pas un identifiant de position fiable.
- **Position :** non. Rien ne rattache la règle à une ligne du `.fml`. Les `ExpressionNode` FHIRPath ont bien un `start`/`end` en coordonnées FML au moment du parse, mais la map passe par R4 puis revient avant la transformation. Les `userData` sont perdus et les expressions sont re-parsées depuis leur chaîne (déduit du code, non vérifié à l'exécution).
- **Cas `Error` :** si la map n'est pas dans le contexte, `throw new Error("Unable to find map ...")` ([4.1.21 L739][m4-error], [5.0.0-rc6 L791][m5-error]). Le `String transform(...)` de plus haut niveau renvoie d'abord `null` si la map manque ([4.1.21 L604-608][m4-transform-null]).

## Différences 4.1.21 vs 5.0

| Sujet | 4.1.21 | 5.0.0-rc6 |
|---|---|---|
| Version du cœur | 6.10.4 ([pom L42][m4-pom]) | 7.0.6 ([pom L42][m5-pom]) |
| Classe d'erreur de syntaxe | `org.hl7.fhir.r5.fhirpath.FHIRLexer$FHIRLexerException` | `org.hl7.fhir.services.fhirpath.FHIRLexer$FHIRLexerException` (supertype commun `org.hl7.fhir.exceptions.FHIRException`) |
| Format du message / `SourceLocation` | `Error @l, c: ...` | identique (`SourceLocation` et `FHIRException` identiques entre les deux tags) |
| Parser FML | copie matchbox de `org.hl7.fhir.r5.utils.structuremap.StructureMapUtilities` | copie matchbox de `org.hl7.fhir.services.fml.StructureMapTools`, modèle R6 ([release rc1][rel-rc1]) |
| Robustesse du lexer | `{` en fin de fichier ([L203-207][c6-lex-brace]), ``%` `` ou `-` en fin de fichier ([L152][c6-lex-152]) : `StringIndexOutOfBoundsException` sans position. Commentaire `/* ` non fermé : `error(...)` créé mais **pas levé** ([L315][c6-lex-315]) | ces cas lèvent `FHIRLexerException` avec position (`Unterminated string` [L182-183][c7-r5-182], `throw error("Unfinished comment")` [L315][c7-r5-315]) |
| Messages de transformation | — | plus nombreux et plus précis (inférence de type, `qty`, `cp`, `id`, types ambigus). Même classe, toujours sans position |
| `throw new Error` map introuvable | oui | oui |

Pour l'ordre par rapport à #248 : un typage fondé sur `FHIRException` et sur la présence d'une `SourceLocation` fonctionne avec les deux versions. Un typage qui teste la classe concrète `FHIRLexerException` devra changer d'import au moment de la migration.

## Ce que le serveur peut distinguer de façon fiable

| Type candidat | Source | Position dispo | Fiabilité |
|---|---|---|---|
| Fichier source/données illisible | `IOException` (`Files.readString`, `FileUtils`) | non | haute (classe Java) |
| Erreur de syntaxe FML | `FHIRLexerException` dans la chaîne de causes du parse | **oui** (ligne, colonne de fin de token) | haute, à condition de remonter la cause (aujourd'hui elle est perdue) |
| Code d'énumération inconnu dans le FML | `FHIRException` non lexer pendant le parse | non | moyenne : on sait que c'est le parse, pas où |
| Plantage interne du lexer (core 6.10.4 seulement) | `StringIndexOutOfBoundsException` pendant le parse | non | basse : à classer comme "erreur de syntaxe sans position" |
| Problèmes de validation de la map | `ValidationMessage` (sévérité, message, `location` FHIRPath) | ligne/col du JSON généré, pas du `.fml` | haute pour la sévérité et le chemin FHIRPath, nulle pour la position FML |
| Erreur à l'exécution de la transformation | `FHIRException` levée par `engine.transform` | non (nom de règle parfois dans le texte) | haute pour "c'est la transformation", basse pour le détail (texte libre) |
| Map introuvable | `java.lang.Error` | non | haute, mais il faut un `catch (Throwable)` ou un catch dédié |
| Erreur inattendue / config | toute autre exception | non | — |

## Questions encore ouvertes

- Le contrat de réponse : garder `text/plain` + 500, ou passer à un JSON typé (`type`, `message`, `line`, `column`), voire à un `OperationOutcome` ? Et quels statuts HTTP (422 pour une erreur FML, 500 pour une panne) ?
- Les `ValidationMessage` de sévérité `ERROR` doivent-ils faire échouer `/validate`, ou rester dans `qa.json` comme aujourd'hui ?
- La position de fin de token convient-elle au diagnostic VS Code, ou faut-il la reculer au début du token (non fourni par l'exception) ?
- Faut-il typer avant ou après #248 ? Le format est stable, seul le package de `FHIRLexerException` change, et les cas `StringIndexOutOfBoundsException` disparaissent après la migration.
- Est-ce la copie matchbox de `StructureMapUtilities` ou celle du cœur qui l'emporte au classpath ? Ce n'est pas vérifiable sans ouvrir les jars. Les deux lèvent les mêmes exceptions du lexer, mais les messages de transformation peuvent différer.
- Le statut de matchbox 5.0.0 final : seules les rc existent sur GitHub. Il faudra revérifier `FHIRLexer`/`StructureMapTools` au tag final.

## Sources

Dépôt (`origin/main` = `46c2a4445f349ee7576dd37f507efc0a587ca819`) :
- `repo-main` : <https://github.com/aphp/fhir-mapbuilder/tree/46c2a4445f349ee7576dd37f507efc0a587ca819>
- `repo-pom` : <https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/pom.xml#L13>
- `ctl-validate` : <https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/controller/MatchBoxController.java#L33-L78>
- `ctl-parse` : <https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/controller/MatchBoxController.java#L80-L96>
- `ctl-create` : <https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/controller/MatchBoxController.java#L107-L109>
- `svc-compile` : <https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/service/MatchBoxService.java#L56-L71>
- `svc-parse` : <https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/service/MatchBoxService.java#L73-L87>
- `svc-validate` : <https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/service/MatchBoxService.java#L90-L109>
- `svc-transform` : <https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/service/MatchBoxService.java#L112-L131>
- `ctl-test` : <https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/test/java/fr/aphp/mapbuilder/controller/MatchBoxControllerTest.java#L193-L205>
- `ts-call` : <https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/vscode-extension/src/ValidationServer.ts#L163-L185>
- Exceptions du dépôt : `fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/model/{CompilationError,ParsingError,TransformationError,ValidationError}.java` au même commit.

Matchbox :
- `m4-pom` : <https://github.com/ahdis/matchbox/blob/v4.1.21/pom.xml#L42>
- `m5-pom` : <https://github.com/ahdis/matchbox/blob/v5.0.0-rc6/pom.xml#L42>
- `m4-parsemap` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L1025-L1051>
- `m4-transform-null` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L599-L631>
- `m4-error` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L729-L750>
- `m4-filter` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L1157-L1170>
- `m4-smu-parse` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L926-L1006>
- `m4-smu-fpe` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L903>
- `m4-smu-fromcode` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L1251-L1261>
- `m4-smu-rulename` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L1385-L1399>
- `m4-smu-2042` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L2042>
- `m4-smu-2096` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L2096>
- `m4-smu-2176` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L2176>
- `m4-msmu` : <https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/ch/ahdis/matchbox/mappinglanguage/MatchboxStructureMapUtilities.java#L106-L200>
- `m5-parsemap` : <https://github.com/ahdis/matchbox/blob/v5.0.0-rc6/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L1100-L1138>
- `m5-error` : <https://github.com/ahdis/matchbox/blob/v5.0.0-rc6/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L781-L800>
- `m5-smt-imports` : <https://github.com/ahdis/matchbox/blob/v5.0.0-rc6/matchbox-engine/src/main/java/org/hl7/fhir/services/fml/StructureMapTools.java#L57-L58>
- `m5-smt-parse` : <https://github.com/ahdis/matchbox/blob/v5.0.0-rc6/matchbox-engine/src/main/java/org/hl7/fhir/services/fml/StructureMapTools.java#L267-L275>
- `rel-rc1` : <https://github.com/ahdis/matchbox/releases/tag/v5.0.0-rc1> (passage de core 6.10.4 à 7.0.1, modèle R6, `parseMapR6`)
- Releases rc4 (core 7.0.5) et rc5/rc6 (core 7.0.6) : https://github.com/ahdis/matchbox/releases

HL7 FHIR core :
- `c6-lex-exc` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L15-L37>
- `c6-lex-ctor` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L53-L80>
- `c6-lex-err` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L135-L141>
- `c6-lex-152` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L152>
- `c6-lex-brace` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L203-L207>
- `c6-lex-inc` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L285>
- `c6-lex-315` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L315>
- `c6-srcloc` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.utilities/src/main/java/org/hl7/fhir/utilities/SourceLocation.java#L24-L26>
- `c6-fhirexc` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.utilities/src/main/java/org/hl7/fhir/exceptions/FHIRException.java#L34>
- `c6-vm` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.utilities/src/main/java/org/hl7/fhir/utilities/validation/ValidationMessage.java#L539-L547>
- `c7-r5-lex` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/7.0.6/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L16-L35>
- `c7-r5-182` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/7.0.6/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L182-L183>
- `c7-r5-315` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/7.0.6/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L315>
- `c7-svc-lex` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/7.0.6/org.hl7.fhir.services/src/main/java/org/hl7/fhir/services/fhirpath/FHIRLexer.java#L17-L35>
- `c7-svc-err` : <https://github.com/hapifhir/org.hl7.fhir.core/blob/7.0.6/org.hl7.fhir.services/src/main/java/org/hl7/fhir/services/fhirpath/FHIRLexer.java#L136-L141>

[repo-main]: https://github.com/aphp/fhir-mapbuilder/tree/46c2a4445f349ee7576dd37f507efc0a587ca819
[repo-pom]: https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/pom.xml#L13
[ctl-validate]: https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/controller/MatchBoxController.java#L33-L78
[ctl-parse]: https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/controller/MatchBoxController.java#L80-L96
[ctl-create]: https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/controller/MatchBoxController.java#L107-L109
[svc-compile]: https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/service/MatchBoxService.java#L56-L71
[svc-parse]: https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/service/MatchBoxService.java#L73-L87
[svc-validate]: https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/service/MatchBoxService.java#L90-L109
[svc-transform]: https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/main/java/fr/aphp/mapbuilder/service/MatchBoxService.java#L112-L131
[ctl-test]: https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/fhir-mapbuilder-validation/src/test/java/fr/aphp/mapbuilder/controller/MatchBoxControllerTest.java#L193-L205
[ts-call]: https://github.com/aphp/fhir-mapbuilder/blob/46c2a4445f349ee7576dd37f507efc0a587ca819/vscode-extension/src/ValidationServer.ts#L163-L185
[m4-pom]: https://github.com/ahdis/matchbox/blob/v4.1.21/pom.xml#L42
[m5-pom]: https://github.com/ahdis/matchbox/blob/v5.0.0-rc6/pom.xml#L42
[m4-parsemap]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L1025-L1051
[m4-transform-null]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L599-L631
[m4-error]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L729-L750
[m4-filter]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L1157-L1170
[m4-smu-parse]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L926-L1006
[m4-smu-fpe]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L903
[m4-smu-fromcode]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L1251-L1261
[m4-smu-rulename]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L1385-L1399
[m4-smu-2042]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L2042
[m4-smu-2096]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L2096
[m4-smu-2176]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/org/hl7/fhir/r5/utils/structuremap/StructureMapUtilities.java#L2176
[m4-msmu]: https://github.com/ahdis/matchbox/blob/v4.1.21/matchbox-engine/src/main/java/ch/ahdis/matchbox/mappinglanguage/MatchboxStructureMapUtilities.java#L106-L200
[m5-parsemap]: https://github.com/ahdis/matchbox/blob/v5.0.0-rc6/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L1100-L1138
[m5-error]: https://github.com/ahdis/matchbox/blob/v5.0.0-rc6/matchbox-engine/src/main/java/ch/ahdis/matchbox/engine/MatchboxEngine.java#L781-L800
[m5-smt-imports]: https://github.com/ahdis/matchbox/blob/v5.0.0-rc6/matchbox-engine/src/main/java/org/hl7/fhir/services/fml/StructureMapTools.java#L57-L58
[m5-smt-parse]: https://github.com/ahdis/matchbox/blob/v5.0.0-rc6/matchbox-engine/src/main/java/org/hl7/fhir/services/fml/StructureMapTools.java#L267-L275
[rel-rc1]: https://github.com/ahdis/matchbox/releases/tag/v5.0.0-rc1
[c6-lex-exc]: https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L15-L37
[c6-lex-ctor]: https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L53-L80
[c6-lex-err]: https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L135-L141
[c6-lex-152]: https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L152
[c6-lex-brace]: https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L203-L207
[c6-lex-inc]: https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L285
[c6-lex-315]: https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L315
[c6-srcloc]: https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.utilities/src/main/java/org/hl7/fhir/utilities/SourceLocation.java#L24-L26
[c6-fhirexc]: https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.utilities/src/main/java/org/hl7/fhir/exceptions/FHIRException.java#L34
[c6-vm]: https://github.com/hapifhir/org.hl7.fhir.core/blob/6.10.4/org.hl7.fhir.utilities/src/main/java/org/hl7/fhir/utilities/validation/ValidationMessage.java#L539-L547
[c7-r5-lex]: https://github.com/hapifhir/org.hl7.fhir.core/blob/7.0.6/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L16-L35
[c7-r5-182]: https://github.com/hapifhir/org.hl7.fhir.core/blob/7.0.6/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L182-L183
[c7-r5-315]: https://github.com/hapifhir/org.hl7.fhir.core/blob/7.0.6/org.hl7.fhir.r5/src/main/java/org/hl7/fhir/r5/fhirpath/FHIRLexer.java#L315
[c7-svc-lex]: https://github.com/hapifhir/org.hl7.fhir.core/blob/7.0.6/org.hl7.fhir.services/src/main/java/org/hl7/fhir/services/fhirpath/FHIRLexer.java#L17-L35
[c7-svc-err]: https://github.com/hapifhir/org.hl7.fhir.core/blob/7.0.6/org.hl7.fhir.services/src/main/java/org/hl7/fhir/services/fhirpath/FHIRLexer.java#L136-L141
