# Données du jeu (`assets/data.json`)

Source : `<installation Satisfactory>/CommunityResources/Docs/en-US.json` et `fr.json` (UTF-16), fournis par le jeu. Copie locale dans `game-docs/`, jamais versionnée.

## Format

| Clé | Contenu |
|---|---|
| `items` | classe → `{en, fr, fl (fluide), raw (ressource brute), ico (icône présente), sink (points), cat, st (taille de pile ; fluides en litres), ev (FICSMAS, optionnel), mj (énergie en MJ des objets solides combustibles, optionnel), ws (recette standard de l'atelier d'équipement, optionnel)}` |
| `recipes` | classe → `{en, fr, alt, mam (alternative du M.A.M., optionnel), m (machine), t (s/cycle), mw (MW moyens à 100 %), i, o}` ; `i`/`o` = `[[objet, quantité par cycle]]`, fluides en m³ |
| `std` | objet → recette par défaut (absente pour les ressources brutes et pour les objets sans recette qui les produise en sortie principale) |
| `opts` | objet → toutes les recettes qui le produisent, triées (standard d'abord) |
| `machines` | classe de machine → nom français officiel |
| `cats` | ordre des catégories du catalogue (se termine par « Autres », « FICSMAS (événement) ») |
| `extractors` | classe d'extracteur → `{fr, mw, rate (/min à 100 % sur gisement normal ; fluides en m³), pur (pureté applicable), res ("solid" ou [ressources]), press (pressuriseur : {fr, mw}, extracteur de puits seulement)}` |
| `drone` | port de drones (`Build_DroneStation_C`) : `{trip (MJ fixes par aller-retour, `mTripPowerCost`), perM (MJ par mètre entre les ports, `mTripPowerPerMeterCost`)}` |
| `buildings` | recette de construction → `{fr, en, g (groupe du menu de construction), i ([[objet, quantité]], coût), ico (descripteur `Desc_…` du bâtiment, si `assets/images/buildings/<ico>.png` existe), m (classe `Build_…` : lien depuis une machine, un extracteur ou une centrale), mw (MW consommés à 100 %), mwr ([min, max] MW d'une puissance variable), gen (centrale, voir plus bas)}` |
| `bcats` | ordre des groupes de bâtiments |

## Règles de génération (`scripts/build_data.py`)

- Seules les recettes fabriquées dans une machine de production sont gardées (pas l'atelier, pas les bâtiments).
- **Alternative** : recette que le jeu affiche comme telle (nom anglais « Alternate: … »). Pas d'après l'id : `Recipe_Alternate_Turbofuel_C` est la recette standard « Turbofuel », débloquée par la recherche Soufre du M.A.M.. **`mam`** : alternative débloquée par une recherche du M.A.M. (`EST_MAM`) et par aucun disque dur (`EST_Alternate`) ; en 1.2 : Charbon compacté, Tissu en polyester. L'infobulle « Alt. » le dit.
- **Recette par défaut** : classement (alternative +100, produit secondaire +50, « Unpackage » +40, convertisseur produisant une ressource brute +30, nom différent de l'objet +1). Exception codée : Lingot de ficsite → `Recipe_FicsiteIngot_AL_C` (les trois recettes sont standard en 1.2 ; l'aluminium demande le moins d'É.M.E. par lingot, 8 contre 12 au caterium et 16 au fer, et c'est le choix de satisfactory-calculator.com).
- **Jamais un sous-produit par défaut** : seules les recettes dont l'objet est la sortie principale peuvent être la recette par défaut. Sans recette standard de ce type, c'est la première recette alternative qui le fabrique en sortie principale, sinon aucune. Avant cette règle, le Charbon compacté avait pour défaut « Carburant ionisé » (dont il n'est qu'un sous-produit) et semblait dépendre de l'Électrolimace bleue. Concernés en 1.2 : Charbon compacté, Résine polymère, Résidus de pétrole lourd (défaut alternatif ; ils étaient en sous-produit de Carburant ionisé, Carburant et Plastique), Foreuse portable (défaut alternatif ; elle n'en avait aucun), Silice dissoute (aucun : sous-produit d'une alternative seulement).
- **`ws`** : pour un objet dont la recette par défaut est alternative, sa recette standard de l'atelier d'équipement (`BP_WorkshopComponent`), si elle existe : seulement affichée sur la fiche, jamais planifiée. En 1.2 : Foreuse portable (2 plaques de fer + 4 barres de fer).
- **Bâtiments** (`buildings`) : recettes du pistolet de construction (`BP_BuildGun`) qui ont un coût et qu'un schéma débloque (112 restes inutilisés écartés : anciens murs pour convoyeur, jonction de pipeline…). Groupe = sous-catégorie du menu (`mSubCategories` du descripteur), rangée sous un titre français codé dans le script (Production, Énergie, Logistique, Organisation, Transport, Spécial, Architecture, FICSMAS ; les véhicules vont en Transport) : les titres du menu ne sont pas dans les fichiers Docs. En architecture, les variantes de même nom et même coût sont fusionnées (Fondation (1 m) existe en plusieurs aspects). Somersloop et Sphère de Mercer n'entrent dans aucune recette de production : absentes de `items`, elles sont retirées du coût (Amplificateur de puissance extraterrestre, Relais du dépôt dimensionnel). En 1.2 : 272 bâtiments, dont 123 d'architecture.
- **Puissance des bâtiments** (`mw`, `mwr`) : `mPowerConsumption` de la classe `Build_…` (descripteur `Desc_X_C` → `Build_X_C`). Puissance variable (accélérateur de particules, convertisseur, encodeur quantique) : `mwr` = `mEstimatedMininumPowerConsumption` et `mEstimatedMaximumPowerConsumption` ; locomotive : `mPowerConsumption` du véhicule (25 à 110 MW). `m` n'est écrit que pour un bâtiment qui consomme, produit, ou fabrique (machines, extracteurs) : 44 en 1.2.
- **Centrales** (`gen`) : `{mw (production), w (eau en m³/min), fuels: [[carburant, /min, déchet, /min]]}`. Carburant/min = MW × 60 ÷ énergie du carburant (`mEnergyValue`, en MJ par litre pour un fluide, d'où × 1 000 par m³) ; eau = MW × `mSupplementalToPowerRatio` × 60 ÷ 1 000 (litres par MJ) ; déchets = carburant/min × `mByproductAmount`. Exemples : charbon 75 × 60 ÷ 300 = 15/min et 45 m³ d'eau ; barre d'uranium 2 500 × 60 ÷ 750 000 = 0,2/min, 10 déchets/min, 240 m³ d'eau. Seuls les carburants présents dans `items` sont gardés. Générateur géothermique : `{geo: true}` (production variable, voir plus bas). Accélérateur extraterrestre : `{mw: 500, boost: 0,1, bf: [Matrice de charge extraterrestre, 5 /min, 0,2]}` (`mBasePowerProduction`, `mBaseBoostPercentage`, et pour la matrice `mBoostDuration` 12 s, `mBoostPercentage`).
- **Puissance** des machines à puissance variable (accélérateur, convertisseur, encodeur) : `constante + facteur / 2` (moyenne).
- **Extracteurs** : foreuses Mk.1 à Mk.3, Puit de pétrole, Pompe à eau, Extracteur de puits de ressources (+ Pressuriseur). Débit = `mItemsPerCycle / mExtractCycleTime × 60` (÷ 1 000 pour les fluides) ; ressources = `mAllowedResources` (toutes les ressources solides pour les foreuses). L'extracteur de puits n'est gardé que pour ce qu'aucun autre extracteur ne donne (azote). La Pompe à eau n'a pas de pureté (posée sur l'eau, pas sur un gisement).
- Noms français : ceux du jeu (`fr.json`).
- Catégories : `scripts/categories.json`. Un nouvel objet absent du fichier tombe dans « Autres » (ou FICSMAS si son nom correspond à `Xmas|CandyCane|Fireworks|Gift|Snow`) et le script le signale.
- Les icônes ne sont pas extraites du jeu : elles viennent du projet [SatisfactoryTools](https://github.com/greeny/SatisfactoryTools). Un nouvel objet sans `assets/images/items/<Item>.png` est signalé.
- Icônes de bâtiments : `www/assets/images/items/<descripteur en minuscules, _ → ->_64.png` de SatisfactoryTools (ex. `desc-workbench-c_64.png` → `Desc_WorkBench_C.png`), récupérées le 2026-12-04. Les 26 absentes de SatisfactoryTools viennent du [wiki Satisfactory](https://satisfactory.wiki.gg/) (fichier du wiki, miniature 64 px via `api.php?action=query&prop=imageinfo&iiurlwidth=64`, récupérées le 2026-12-04) : `Desc_Stairs_Left_01_C` ← `Stairs Left.png`, `Desc_Stairs_Right_01_C` ← `Stairs Right.png`, `Desc_Fence_01_C` ← `Industrial Railing.png`, `Desc_WalkwayRamp_C` ← `Walkway Ramp.png`, `Desc_WalkwayStraight_C` ← `Walkway Straight.png`, `Desc_WalkwayT_C` ← `Walkway T-Crossing.png`, `Desc_WalkwayTurn_C` ← `Walkway Turn.png`, `Desc_BigGarageDoor_16x8_C` ← `Roll-Up Gate (FICSIT).png`, `Desc_BigGarageDoor_16x8_Steel_C` ← `Roll-Up Gate (Steel).png`, `Desc_HyperTubeJunction_C` ← `Hypertube Junction.png`, `Desc_HypertubeTJunction_C` ← `Hypertube Branch.png`, `Desc_PipelineJunction_T_C` ← `Pipeline T-Junction.png`, `Desc_LargeFan_C` ← `Large Fan.png`, `Desc_LargeVent_C` ← `Large Vent.png`, `Desc_StackableShelf_C` ← `Basic Shelf Unit.png`, `Desc_ElevatorFloorStop_C` ← `Elevator Floor Stop.png`, `Desc_Elevator_C` ← `Personnel Elevator.png`, `Desc_ConveyorWallHole_C` ← `Conveyor Wall Hole.png`, `Desc_ConveyorMonitor_C` ← `Conveyor Throughput Monitor.png`, `Desc_Beam_H_C` ← `H-Beam.png`, `Desc_Beam_Shelf_C` ← `Shelf Beam.png`, `Desc_ConveyorAttachmentMergerPriority_C` ← `Priority Merger.png`, `Desc_PortalPotty_C` ← `SPWN.png`, `Desc_RailroadEndStop_C` ← `Buffer Stop.png`, `Desc_FluidTruck_C` ← `Fluid Truck.png`, `Desc_FluidTruckStation_C` ← `Fluid Truck Station.png`. Portail roulant : la variante de base (plaques de fer + béton) prend l'icône FICSIT, la variante acier l'icône Steel. Un bâtiment sans icône affiche un carré vide, et le script le liste.

## Régénérer après une mise à jour du jeu

```bash
cp "<Satisfactory>/CommunityResources/Docs/en-US.json" "<Satisfactory>/CommunityResources/Docs/fr.json" game-docs/
python3 scripts/build_data.py game-docs assets/data.json
```

Avec les fichiers 1.2, le script reproduit `assets/data.json` à l'identique (vérifié le 2026-11-09, même SHA-256 ; le 2026-12-03, ajout de `buildings` et `bcats`, le reste inchangé).

## Valeurs absentes des fichiers Docs

| Valeur | Utilisée | Source |
|---|---|---|
| Wagon : 32 emplacements | Transport | wiki, non relue dans les fichiers du jeu |
| Wagon fluide : 1 600 m³ | Transport | wiki, non relue dans les fichiers du jeu |
| Drone : 9 piles par trajet | Transport | wiki, non relue dans les fichiers du jeu |
| Carburants acceptés par le port de drones : batterie, carburant, turbocarburant, carburant de fusée et carburant ionisé conditionnés, barres d'uranium et de plutonium | Transport (`DRONE_FUELS`) | [wiki Drone](https://satisfactory.wiki.gg/wiki/Drone) ; leur énergie vient des fichiers du jeu |
| Distance du coût par mètre : celle entre les deux ports (aller), pas l'aller-retour | Transport | déduite de relevés de joueurs (≈ 45 000 à 54 000 MJ pour 3 km, sous les 60 000 MJ qu'imposerait l'aller-retour) ; non confirmée par les fichiers du jeu |
| Chargement / déchargement : 27 s chacun | Transport | fichiers du jeu, `mTimeToCompleteLoad/Unload` |
| Pureté des gisements : impur × 0,5, normal × 1, pur × 2 | Mon usine (extraction) | wiki ([Resource Well Pressurizer](https://satisfactory.wiki.gg/wiki/Resource_Well_Pressurizer) : 30 / 60 / 120 m³/min par extracteur de puits) |
| Générateur géothermique : 100 MW (impur), 200 MW (normal), 400 MW (pur) en moyenne | Fiche bâtiment | [wiki Geothermal Generator](https://satisfactory.wiki.gg/wiki/Geothermal_Generator) ; les fichiers donnent seulement `mVariablePowerProductionFactor` = 200 |
| Nœuds satellites par puits : variable | Mon usine (azote) | wiki, même page : « chaque puits a un nombre différent de nœuds » ; d'où un seul pressuriseur compté |
