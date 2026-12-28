# Provenance du reference corpus

Tout ce dossier, sauf `expected/`, `cases.json` et les fichiers dérivés listés plus bas, est copié **octet pour octet** depuis deux dépôts publics d'AP-HP, figés aux commits suivants :

| Dépôt | Commit | Licence |
|---|---|---|
| [`aphp/IG-fhir-dm`](https://github.com/aphp/IG-fhir-dm) | `b79cdee0fc5c43750c87c0493f95f5758ee26943` | HL7 FHIR license ([`LICENSE`](https://github.com/aphp/IG-fhir-dm/blob/b79cdee0fc5c43750c87c0493f95f5758ee26943/LICENSE)) |
| [`aphp/IG-FHIR-EDSH-SOCLE-COMMUN`](https://github.com/aphp/IG-FHIR-EDSH-SOCLE-COMMUN) | `c109e4d2fa0bea31351c27171af39478da12fa56` | HL7 FHIR license ([`LICENSE`](https://github.com/aphp/IG-FHIR-EDSH-SOCLE-COMMUN/blob/c109e4d2fa0bea31351c27171af39478da12fa56/LICENSE)) |

Les sorties attendues (`expected/`) sont capturées sur l'état de `main` du 2026-11-29 :
- **moteur :** matchbox-engine **4.1.21**, avec la copie corrigée de `LazyTerminologyLoader` (#276, #277) ;
- **plateforme :** Spring Boot 3.5.16, Java 21 ;
- **chargement des paquets :** la résolution des dépendances de #292, avec le correctif #294.

**Régénération du 2026-11-30** (#297), même plateforme : seule `ruleDate` change dans les `output-qa.json`, du format de date par défaut du JDK (`Mar 1, 2023, 12:00:00 AM`, `Jun 27, 2023, 12:00:00 AM`) à `yyyy-MM-dd` (`2023-03-01`, `2023-06-27`), sans changement de jour. Le serveur sérialise désormais ce champ avec un format fixe, pour que le corpus donne le même résultat sous JDK 17 et sous JDK 21+.

**Régénération du 2026-11-30** (#304, Spring Boot 4.1.3 → 4.2.0, Spring Framework 7.1.0) : les réponses `problem+json` n'ont plus de champ `instance` (le chemin de la requête). C'est le seul écart, dans 10 fichiers `parse.json` et `validate.json`. Personne ne lit ce champ, ni l'extension ni l'ADR 0008 : l'écart est accepté.

**Régénération du 2026-12-06** (#248, matchbox-engine 4.1.21 → 5.0.0, `org.hl7.fhir.*` 6.10.4 → 7.0.8, sans la copie de `LazyTerminologyLoader`) : 13 cas sur 18 changent. Chaque écart a été revu et accepté.
- **Transformation, `c()` et `cc()` :** le display écrit dans la map est gardé. En 4.1.21, le moteur le remplaçait par celui de la terminologie (`'Patient Identifier'` devenait `Patient internal identifier`) ou le perdait quand le code n'y était pas (LOINC). Sans display dans la map, le résultat n'en a plus : 4.1.21 en ajoutait un depuis la terminologie (`Active`, `Confirmed`, `Vital Signs`, `inpatient encounter`). Cas `ehr2fsl` et `q2fsl`.
- **Validation (QA), faux positif en ERROR :**
  - une variable déclarée sur l'extension d'une cible choice remplie par `cast()` (`deceasedDate.extension as DeathSourceExtension`) est déclarée inconnue dans les règles imbriquées (`SM_TARGET_CONTEXT_UNKNOWN`) ;
  - la transformation produit pourtant l'extension ;
  - `ehr2fsl` passe de 0 à 2 ERROR ;
  - en 4.1.21, la QA s'arrêtait sur `deceasedDate.extension`, avec un `SM_TARGET_PATH_MULTIPLE_MATCHES` qui disparaît ;
  - signalé en amont : hapifhir/org.hl7.fhir.core#2934.
- **Validation (QA), warning trompeur :**
  - une copie simple (`tgt.x = src`) dont la source n'a pas de type connu reçoit `SM_TARGET_TRANSFORM_TYPE_UNPROCESSIBLE` (« type parameter for copy »), alors qu'elle n'a pas de paramètre de type ;
  - la source peut être sans type connu pour trois raisons : une structure absente, un élément inconnu, ou une variable que la QA ne sait pas typer ;
  - cela fait 18 warnings dans `core-physical2fhir` (les tables `Core*` manquent au paquet, ce que `SM_GROUP_INPUT_TYPE_UNKNOWN_STRUCTURE` signale déjà), 3 dans `q2fsl`, 1 dans `ehr2fsl` et 1 dans `broken-validation` (source `src.notAnElement`) ;
  - signalé en amont : hapifhir/org.hl7.fhir.core#2935.
- **Validation (QA), autres changements :**
  - les warnings `Transform … not checked yet` disparaissent, car `translate`, `cast`, `c`, `evaluate` et `truncate` sont maintenant vérifiés. `core-fhir2omop-location` n'a donc plus de constat, et le serveur n'écrit plus son `output-qa.json` ;
  - un faux ERROR (`Address` jugé incompatible avec `Address`) disparaît de `core-fhirpatient2omop` ;
  - `core-simpleobservation2omop-measurement` dit que les ConceptMap ne sont pas résolues, ce qui est exact (voir plus bas) ;
  - des warnings `Multiple types are possible` apparaissent sur les cibles choice, et un `SM_TARGET_TRANSLATE_BINDING_TARGET` sur un `translate()` de `core-physical2fhir` ;
  - certains constats visent l'élément plutôt que la source ou la cible (`location` en `….element[0]`), et ceux des nouvelles règles portent la `ruleDate` `2026-09-30` ;
  - les colonnes (`col`) bougent avec la forme de la StructureMap.
- **Parsing :**
  - les cibles n'ont plus de `contextType: "variable"` dans la StructureMap R4 renvoyée ;
  - la narrative garde les commentaires placés juste avant une `}`.
- **Erreurs de transformation :**
  - le refus d'une cible inconnue (`broken-engine-error`) passe d'un `java.lang.Error` à une `FHIRException`, avec un texte plus précis. Il reste en `422 transformation` ;
  - dans la NPE de `core-physical2fhir`, la classe nommée devient `org.hl7.fhir.model.core.StructureDefinition`.

Le cas `literal-source-param-repro-fails` ne change pas : le bug n'est pas corrigé en 5.0.0.

**Régénération du 2026-12-28** (remplace #370, matchbox-engine 5.0.1 → 5.0.4, `org.hl7.fhir.*` 7.0.10 → 7.0.11) : 15 cas sur 18 changent. Chaque écart a été revu et accepté.

- **Erreur de transformation :** quand la StructureDefinition source est introuvable, le moteur lève depuis la 5.0.2 une `FHIRException` qui la nomme, au lieu d'une `NullPointerException`. L'erreur de `core-physical2fhir` change donc de texte et reste en `422 transformation`.
- **Validation (QA) :** chaque constat porte maintenant le champ `validationContext`, le profil contre lequel la map est validée (`http://hl7.org/fhir/StructureDefinition/StructureMap|4.0.1`). En 5.0.1, seuls 20 constats sur 782 l'avaient, 10 dans `core-business2physical` et 10 dans `core-physical2fhir`, avec la même valeur. Les constats eux-mêmes ne changent pas.

## Paquets des IG (`packages/`)

Ces paquets sont publiés par GitHub Pages via GitHub Actions. Ils n'ont pas de branche `gh-pages` à figer : on fige donc le fichier téléchargé lui-même.

| Fichier | Paquet | URL | Téléchargé le | sha256 |
|---|---|---|---|---|
| `aphp.fhir.fr.dm.tgz` | `aphp.fhir.fr.dm#0.1.0` | https://aphp.github.io/IG-fhir-dm/package.tgz | 2026-11-29 | `a94210902ae49f5d4502dc06f19aae037ed02c9799eae359d599a6e0fa783b6c` |
| `aphp.fhir.fr.edsh.tgz` | `aphp.fhir.fr.edsh#0.1.0` | https://aphp.github.io/IG-FHIR-EDSH-SOCLE-COMMUN/package.tgz | 2026-11-29 | `c8a154aa3ae98751e084cbd1a80ed25b3b4308c5792ad4a88a8ceb64a9a2bb73` |

`aphp.fhir.fr.dm` dépend de `aphp.fhir.fr.edsh#dev`. Le test installe `aphp.fhir.fr.edsh.tgz` sous la version `dev` dans le cache du corpus, ce qui satisfait cette dépendance.

Les dépendances publiques (`hl7.fhir.uv.sdc` 3.0.0, `hl7.fhir.fr.core` 2.1.0, `ans.fhir.fr.annuaire` 1.1.0, `ans.fr.nos` 1.3.0, `org.sql-on-fhir.ig` 2.0.0) **ne sont pas copiées**. Elles viennent de packages.fhir.org (voir `README.md`). `org.sql-on-fhir.ig` est un IG R5 : le serveur ne le charge pas dans le moteur R4 et le signale dans `missing` (#294).

**Le paquet publié de `aphp.fhir.fr.dm` est en décalage avec les maps du commit figé.** Il ne contient ni `StructureDefinition/CoreDataSet` (et les tables `Core*` du modèle physique), ni `ConceptMap/LabAnalyses`. Les cas `core-business2physical`, `core-physical2fhir` et `core-simpleobservation2omop-measurement` échouent donc à la transformation (`422 transformation`), faute de ces définitions. Ce n'est pas un défaut du moteur, mais c'est le comportement réel du serveur avec ces fichiers, donc il est figé tel quel. Ces cas couvrent quand même le parsing, la compilation et la validation de leurs maps. L'erreur de `core-physical2fhir` nomme la définition absente (`Unable to find source StructureDefinition …/CoreDataSet`). Le jour où le paquet publié se resynchronise, une nouvelle copie demandera une régénération revue.

## Maps (`maps/`)

| Fichier | Dépôt | Chemin d'origine |
|---|---|---|
| `StructureMap-EHR2FSL.fml` | IG-fhir-dm | `input/fml/StructureMap-EHR2FSL.fml` |
| `StructureMap-CoreBusiness2Physical.fml` | IG-fhir-dm | `input/fml/usages/core/StructureMap-CoreBusiness2Physical.fml` |
| `StructureMap-CoreFHIR2OMOP.fml` | IG-fhir-dm | `input/fml/usages/core/StructureMap-CoreFHIR2OMOP.fml` |
| `StructureMap-CoreFHIR2OMOPDeath.fml` | IG-fhir-dm | `input/fml/usages/core/StructureMap-CoreFHIR2OMOPDeath.fml` |
| `StructureMap-CoreFHIR2OMOPLocation.fml` | IG-fhir-dm | `input/fml/usages/core/StructureMap-CoreFHIR2OMOPLocation.fml` |
| `StructureMap-CoreFHIR2OMOPMeasurement.fml` | IG-fhir-dm | `input/fml/usages/core/StructureMap-CoreFHIR2OMOPMeasurement.fml` |
| `StructureMap-CoreFHIR2OMOPPerson.fml` | IG-fhir-dm | `input/fml/usages/core/StructureMap-CoreFHIR2OMOPPerson.fml` |
| `StructureMap-CoreFHIRPatient2OMOP.fml` | IG-fhir-dm | `input/fml/usages/core/StructureMap-CoreFHIRPatient2OMOP.fml` |
| `StructureMap-CorePhysical2FHIR.fml` | IG-fhir-dm | `input/fml/usages/core/StructureMap-CorePhysical2FHIR.fml` |
| `StructureMap-CoreSimpleObservation2OMOPMeasurement.fml` | IG-fhir-dm | `input/fml/usages/core/StructureMap-CoreSimpleObservation2OMOPMeasurement.fml` |
| `StructureMap-Q2FSL.fml` | IG-FHIR-EDSH-SOCLE-COMMUN | `input/fml/StructureMap-Q2FSL.fml` |
| `literal-source-param-repro-fails.fml` | IG-FHIR-EDSH-SOCLE-COMMUN | `docs/matchbox-issues/literal-source-param/repro-fails.fml` |
| `literal-source-param-repro-fixed.fml` | IG-FHIR-EDSH-SOCLE-COMMUN | `docs/matchbox-issues/literal-source-param/repro-fixed.fml` |

### Bug Matchbox connu : `literal-source-param`

Le cas `literal-source-param-repro-fails` reproduit un rejet, par le moteur, d'un paramètre `source` lié à un littéral. Ce paramètre est pourtant permis par la grammaire FML. L'analyse est dans le dossier d'origine : [`docs/matchbox-issues/literal-source-param/`](https://github.com/aphp/IG-FHIR-EDSH-SOCLE-COMMUN/tree/c109e4d2fa0bea31351c27171af39478da12fa56/docs/matchbox-issues/literal-source-param).

Sa sortie attendue est **le comportement du moteur, même s'il est faux** : capturé sur 4.1.21, inchangé en 5.0.0 (#248). Si un futur moteur corrige le bug, l'écart apparaîtra et devra être accepté explicitement dans la PR de migration. `repro-fixed` est le cas témoin, sans paramètre littéral.

## Entrées (`inputs/`)

| Fichier | Dépôt | Chemin d'origine | Utilisé par |
|---|---|---|---|
| `test-ehr-Dupont-Jean.json` | IG-fhir-dm | `input/test/map/test-ehr-Dupont-Jean.json` | `ehr2fsl` |
| `CoreDataSet-test.json` | IG-fhir-dm | `input/test/map/usages/core/CoreDataSet-test.json` | `core-physical2fhir` |
| `QuestionnaireResponse-cas-1-usage-core.json` | IG-FHIR-EDSH-SOCLE-COMMUN | `input/resources/usages/core/cas1/QuestionnaireResponse-cas-1-usage-core.json` | `q2fsl`, `core-business2physical` |
| `Patient-cas1-pat-01.json` | IG-FHIR-EDSH-SOCLE-COMMUN | `input/resources/usages/core/cas1/Patient-cas1-pat-01.json` | `core-fhir2omop-death`, `core-fhir2omop-person`, `core-fhirpatient2omop`, cas d'erreur |
| `Observation-cas1-bio-hb-01.json` | IG-FHIR-EDSH-SOCLE-COMMUN | `input/resources/usages/core/cas1/Observation-cas1-bio-hb-01.json` | `core-fhir2omop-measurement`, `core-simpleobservation2omop-measurement` |
| `literal-source-param-example-patient.json` | IG-FHIR-EDSH-SOCLE-COMMUN | `docs/matchbox-issues/literal-source-param/example-patient.json` | `literal-source-param-repro-*` |

## Fichiers dérivés

Ces fichiers ne sont pas des copies. Ils sont dérivés des fichiers ci-dessus, pour ce corpus :

| Fichier | Dérivé de | Pourquoi |
|---|---|---|
| `inputs/Bundle-cas1-pat-01.json` | `Patient-cas1-pat-01.json`, dans un `Bundle` de type `collection` | `CoreFHIR2OMOP` prend un `Bundle` en source, et les IG n'en ont pas d'exemple. |
| `inputs/Address-cas1-pat-01.json` | `address[0]` de `Patient-cas1-pat-01.json` | `CoreFHIR2OMOPLocation` prend un `Address`, un type de données et non une ressource : le moteur ne sait pas le transformer seul. Le cas couvre donc le parsing, la compilation et la validation, et sa transformation échoue. |
| `inputs/not-json.json` | — | Une entrée que le moteur ne sait pas lire (cas `broken-transformation`). |
| `maps/CoreFHIR2OMOPPerson-broken-syntax.fml` | `StructureMap-CoreFHIR2OMOPPerson.fml`, sans le `->` de la règle `src.id` | Une erreur de syntaxe FML, `422 fml-syntax` avec sa position (cas `broken-syntax`). |
| `maps/CoreFHIR2OMOPPerson-broken-validation.fml` | `StructureMap-CoreFHIR2OMOPPerson.fml`, avec la source `src.notAnElement` au lieu de `src.id` | Une map dont la validation produit un constat ERROR, rapporté dans `qa.json` avec un `200` (cas `broken-validation`). La transformation passe : la source inconnue ne trouve simplement rien. |
| `maps/CoreFHIR2OMOPPerson-broken-target.fml` | `StructureMap-CoreFHIR2OMOPPerson.fml`, avec la cible `tgt.not_a_column` au lieu de `tgt.person_source_value` | Une map que le moteur refuse en transformant, par un `java.lang.Error` (« Cannot set property not_a_column on omop-person ») et non une `Exception` (cas `broken-engine-error`). Depuis #296, c'est un `422 transformation` avec le texte du moteur, écrit dans `result.json`. La validation rapporte aussi la cible inconnue dans `qa.json`. |

Le cas `broken-data-absent` désigne `inputs/absent.json`, un fichier qui n'existe pas, pour obtenir le `500 file-unreadable`.
