# Calculs

## Mon usine (`plan(targets)`)

- Calcul de l'usine active seulement : les usines sont indépendantes (pas de total commun, pas d'échange de pièces entre elles).

- Point fixe itératif : la demande de chaque pièce génère des machines, dont les sorties secondaires sont déduites de la demande des autres (`supply`, `supplyBy`), jusqu'à stabilisation (`converged`). Si les recettes choisies forment une boucle qui ne converge pas, la page l'indique.
- Recettes au choix pour une pièce (`recipeValues`) : seulement celles dont elle est la sortie principale, plus « Fourni de l'extérieur » (ou « Extraction » pour une ressource). Une recette qui la donne en sous-produit n'est jamais proposée : planifier la pièce avec elle ferait tourner des machines pour une autre pièce (Charbon compacté par Carburant ionisé). Un tel choix déjà enregistré dans une usine est retiré au chargement, et ignoré dans un lien partagé.
- Résultat : `demand`, `supply`, `mach`, `raw`, `recovered`, `surplus`, `nMach`, `mw`, `flows` (consommateur → quantité), `supplyBy`.
- Machines : « 1 machine à X % » ou « N machines, dont 1 à X % » (pas d'overclocking des machines de production ni de Somersloop dans le calcul).
- **Puissance** (`powerOf`) : le jeu fait consommer à une machine `MW × cadence^1,321929` (`mPowerConsumptionExponent`, = log2(2,5), le même pour les machines de production et les extracteurs) : à 50 %, 40 % de sa puissance ; à 25 %, 16 %. Pour n machines (n fractionnaire) : **réel** = ⌊n⌋ × MW + MW × (n − ⌊n⌋)^1,321929 (les machines entières à 100 %, la dernière à la cadence nécessaire) ; **à 100 %** = ⌈n⌉ × MW (chaque machine entière à pleine cadence : la capacité électrique à prévoir ; en jeu, une machine qui manque d'entrées s'arrête par moments et consomme moins). Exemple : 2,5 constructeurs → 8 + 4 × 0,4 = 9,6 MW réels, 12 MW à 100 % (l'ancien calcul linéaire donnait 10 MW). Machines à puissance variable : même calcul sur leur puissance moyenne.
- Tuile « MW consommés » : le réel en grand, puis « X MW si tout tourne à 100 % » et la part d'extraction (réelle) ; infobulle d'explication. Colonne MW des étapes : le réel, et en dessous la valeur à 100 % si elle diffère.
- Étapes : la ligne d'une pièce affiche ce qui est fabriqué (sans la part récupérée) et son surplus. Le détail d'une étape liste sa « Destination » (« 225/min pour Lingot d'aluminium » : quantité d'abord, puis la pièce qu'elle alimente), puis ses sous-produits répartis au prorata (`byprodOf`) en « Surplus réutilisé » (part de `recovered`, consommée ailleurs dans la chaîne, suivie de ses consommateurs : `usedFor`, au prorata de `flows`) et « Surplus à évacuer » (part de `surplus`).
- Arbres : nets des sous-produits (`netSplit`) : « dont X récupérés, sous-produit de … », le reste à fabriquer ou amener.

## Extraction des ressources brutes (`extractionOf`, `extractionTotals`)

- Chaque ressource brute de « Ressources à amener » reçoit un extracteur (`data.json` → `extractors`) : foreuses Mk.1 à Mk.3 pour les solides, Puit de pétrole, Pompe à eau, Extracteur de puits de ressources pour l'azote (seul extracteur possible).
- Débit d'un extracteur = débit à 100 % sur gisement normal × pureté (impur 0,5, normal 1, pur 2). La Pompe à eau n'a pas de pureté (120 m³/min).
- Extracteur par défaut : la plus petite foreuse qui couvre seule le besoin sur le gisement choisi (normal par défaut) ; au-delà, plusieurs Mk.3. Exemple : 90/min → 1 Mk.2, 262,5/min → 2 Mk.3. Un choix égal au défaut n'est pas gardé : le défaut suit le besoin.
- Nombre = besoin ÷ débit, arrondi au supérieur. MW comme les machines (`powerOf`) : réel, et « (X à 100 %) » quand il diffère. Exemple : 90 calcaire/min en Mk.2 (120/min) = 0,75 extracteur → 15 × 0,75^1,321929 = 10,25 MW (15 à 100 %).
- Azote : extracteurs sans consommation, plus 1 Pressuriseur de puits de ressources (150 MW), compté pour un seul puits.
- Tuiles : « N machines au total, dont X extracteurs » (pressuriseur compris) et « MW consommés, X MW si tout tourne à 100 %, dont Y MW d'extraction ».
- Choix par ressource (extracteur, pureté, cadence) : bouton sous la carte de la ressource (toujours présent, la cadence se règle partout), fenêtre `#xmenu`, enregistré dans l'usine (`ext`), partagé dans le lien.
- **Cadence et éclats de charge** (`ext.k`, 1 à 250 %, `clockOf`) : débit d'un extracteur × cadence ; l'extracteur par défaut est la plus petite foreuse qui suffit seule à cette cadence. Les extracteurs entiers tournent à la cadence choisie, le dernier à la cadence nécessaire (n − ⌊n⌋) × cadence. Éclats (`shardsFor`) : 1 par tranche de 50 % commencée au-delà de 100 % (150 % → 1, 200 % → 2, 250 % → 3), comptés pour chaque extracteur entier, et pour le dernier selon sa propre cadence. Puissance : `powerOf` à la cadence (MW × cadence^1,321929) ; la valeur entre parenthèses est alors « à X % » (tous les extracteurs entiers à la cadence choisie), et la tuile dit « si aucune machine n'est ralentie ». Puits de ressources (azote) : la cadence est celle du pressuriseur, qui règle tout le puits : débit des extracteurs × cadence, pressuriseur 150 × cadence^1,321929 MW, éclats d'un seul pressuriseur. Exemple : 450 minerai de fer/min à 250 % → 1 Mk.3 (600/min) à 187,5 %, 2 éclats, 45 × 1,875^1,321929 = 103,3 MW (151,1 à 250 %). Total des éclats sous « Ressources à amener ». Un Mk.3 sur gisement pur à 250 % sort 1 200/min, le maximum d'un tapis Mk.6 ; un puits de pétrole pur à 250 %, 600 m³/min, le maximum d'un tuyau Mk.2 : aucun extracteur ne dépasse son convoyeur.

## Fiche pièce (`rawLine`)

- « Ressources brutes au total » d'une recette : seule la machine de la carte utilise cette recette. Ses entrées sont planifiées avec les recettes standard (`plan(entrées, given)`), et ses autres sorties sont déduites de leurs besoins (`given`). La pièce elle-même, si la chaîne la consomme plus bas, vient donc de sa recette standard ou du gisement. Sans cette règle, une recette qui donne la pièce en sous-produit bouclait (eau des Rebuts d'aluminium : la solution d'alumine consomme plus d'eau que la recette n'en rend).
- Les recettes sont réparties en « Autres recettes » (la pièce est la sortie principale) et « Obtenu en sous-produit » (recettes d'autres pièces qui la donnent aussi). Les deux sections sont fermées par défaut (`othersOpen`) : une section dépliée le reste en passant par Mon usine ou Transport et au changement de mode de quantités, et se referme à l'ouverture d'une autre fiche ; l'étiquette Alt. est sur chaque recette alternative, pas sur le titre de section.
- Pièce sans recette standard qui la fabrique en sortie principale (`noStd` : pas de `std`, ou `std` alternative) : « Fabriqué dans » est remplacé par un message (`noStdNote`) au style de celui d'une ressource brute : nombre de recettes standard qui la donnent en sous-produit, de recettes alternatives qui la fabriquent directement, et ce que fait « Ajouter à mon usine ». Sa recette par défaut alternative reste listée dans « Autres recettes ». Étiquette « Sous-produit » à côté du nom si elle s'obtient en sous-produit (`isByp`). Recette d'atelier (`ws`) affichée pour 1 pièce. Pas de gain par machine (`speedTag`) : il n'y a pas de recette standard à comparer.

## Transport

- Wagon : 32 emplacements × taille de pile ; wagon fluide 1 600 m³ (sources : [donnees.md](donnees.md)).
- Aller-retour effectif = temps saisi + 54 s si « arrêts » est coché (27 s chargement + 27 s déchargement).
- Débit d'alimentation d'un quai = 2 × tapis choisi (fluides : 2 × 600 m³/min).
- Wagons = max(ceil(débit / débit par wagon), ceil(débit / alimentation des quais)).
- Au-delà de `maxW` wagons (8 par défaut) : plusieurs trains identiques partageant les gares, ou locomotives supplémentaires (1 par 8 wagons) selon l'option.
- Trains mixtes : une composition par train.
- Source « Ressources de Mon usine » : les ressources de l'usine active, choisie par des boutons ; le choix tapis / train / drones est gardé par usine.
- Débit par quai = débit de la ressource ÷ ses quais (les trains identiques se partagent les mêmes quais) ; tapis par quai = ce débit ÷ un tapis du niveau choisi, arrondi au-dessus (2 au plus par construction).
- Drones : 9 piles par trajet ; fluides impossibles.
- Carburant des drones : énergie d'un aller-retour = 24 000 MJ + 6 MJ × distance entre les héliports en mètres (fichiers du jeu) ; carburant par aller-retour = cette énergie ÷ énergie du carburant choisi (batterie 6 000 MJ, etc.), fractions comprises (le port garde le reste) ; carburant/min = drones × carburant par aller-retour ÷ durée saisie. La durée ne sert qu'au nombre de drones et au débit, la distance qu'au carburant. Distance nulle refusée : 0 km compte pour 1 km (valeur par défaut), et le champ l'affiche en le quittant. Carburant choisi dans la même liste déroulante que les recettes (`#rmenu`), avec icône, énergie et quantité par aller-retour.
- Héliports : un héliport possède un seul drone (aller-retour vers un héliport de l'autre côté) mais reçoit sans limite ceux des autres. Un drone basé à l'arrivée rapporte la ressource au retour, donc héliports = max(drones, 2) par ressource : 1 drone → 2 héliports (dont celui d'arrivée sans drone) ; N ≥ 2 drones → N héliports, 1 drone dans chacun, répartis des deux côtés. Le carburant peut être déposé dans un autre héliport que celui d'origine du drone, à l'un des deux bouts de son trajet (constaté en jeu par l'utilisateur ; le wiki parle seulement de l'héliport d'origine). Carte « héliports » séparée de la carte « drones » dans le total.
- Affichage : « Comparaison » (une case par transport, détail du calcul en infobulle), puis « À construire » (un bloc par ressource ou par train mixte, avec la ligne de calcul visible pour le tactile), un total en cartes (trains, gares et quais, tapis, drones, héliports, MW) et des « Repères » numérotés, affichés seulement quand l'élément concerné est présent (train mixte, plusieurs trains ou locomotives, quais, héliports).
- Tapis : niveaux 60 / 120 / 270 / 480 / 780 / 1 200 ; tuyaux 300 / 600 m³/min.

## Limites connues

- Pas d'overclocking des machines de production ni de Somersloop dans Mon usine (la cadence ne se règle que pour les extracteurs).
- Extraction : une seule pureté par ressource ; pas de puits de ressources pour l'eau et le pétrole ; un seul puits (un pressuriseur) compté pour l'azote, le nombre de nœuds satellites variant d'un puits à l'autre.
- Puissance moyenne seulement pour les machines à puissance variable.
- Capacités wagon et drone reprises du wiki, non relues dans les fichiers du jeu.
- Carburant des drones : distance à vol d'oiseau, le relief peut allonger le trajet ; distance prise pour l'aller entre les ports (voir [donnees.md](donnees.md)).
- Pas de comparaison de coût de construction entre tapis, trains et drones.
