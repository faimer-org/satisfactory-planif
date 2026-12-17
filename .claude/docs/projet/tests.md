# Tests

```bash
npm install
npx playwright install chromium
npm test
```

`tests/smoke.js` lance un serveur local et vérifie, sans erreur dans la console, des valeurs calculées à la main depuis `assets/data.json` :

| Cas | Attendu |
|---|---|
| Cadre modulaire lourd 2/min, recettes standard | 480 minerai de fer, 180 charbon, 180 calcaire /min |
| Idem avec Lingot de fer pur (7 minerai + 4 eau → 13 lingots) | 300 lingots → 161,54 + 180 (acier) = 341,54 minerai, 92,31 m³ d'eau |
| Lingot d'aluminium 60/min | 60 m³ d'eau nette (après recyclage) |
| Sculptrice biochimique 2/min, recettes standard (Lingot de ficsite à l'aluminium) | 40 trigons → 13,33 lingots de ficsite → 26,67 É.M.E. réanimée (× 4 = 106,67 É.M.E.) et 53,33 lingots d'aluminium (53,33 bauxite, 26,67 quartz brut) ; 262,5 minerai de fer, 139,17 charbon, 63,33 m³ d'eau. Mêmes totaux que satisfactory-calculator.com |
| Carburant de fusée 100 m³/min, recettes par défaut | 1 Mélangeur (6 turbocarburant + 1 acide nitrique → 10 carburant de fusée + 1 charbon compacté / 6 s) : 60 m³ de turbocarburant, 10 m³ d'acide nitrique, 10 charbon compacté rendus ; Turbocarburant standard (6 carburant + 4 charbon compacté → 5 / 16 s) : 3,2 raffineries → 72 m³ de carburant, 48 charbon compacté − 10 = 38 → Alt. Charbon compacté : 38 charbon + 38 soufre ; carburant (6 pétrole → 4 + 3 résine / 6 s) : 108 m³ de pétrole ; acide nitrique (12 azote + 3 eau + 1 plaque → 3 / 6 s) : 40 m³ d'azote, 10 m³ d'eau, 3,33 plaques → 5 minerai de fer |
| Sculptrice biochimique 2/min, extraction par défaut | plus petite foreuse qui suffit seule, gisement normal (Mk.1 60, Mk.2 120, Mk.3 240/min) : pétrole 252/120 × 40 = 84, eau 63,33/120 × 20 = 10,56, cuivre 267/240 × 45 = 50,06, fer 262,5/240 × 45 = 49,22, charbon 139,17/240 × 45 = 26,09, É.M.E. 106,67/120 × 15 = 13,33, calcaire 90/120 × 15 = 11,25, caterium 62,4/120 × 15 = 7,8, bauxite 53,33/60 × 5 = 4,44, quartz 26,67/60 × 5 = 2,22 → 258,98 MW et 14 extracteurs ; tuiles « 116 machines au total dont 14 extracteurs » et « 1 390,82 MW à 100 % dont 258,98 MW d'extraction » ; Calcaire en Mk.1 choisi : 90/60 → 2 Mk.1, 7,5 MW, enregistré dans `sp-extract`, puis « Revenir au réglage par défaut » ; Échap ferme la fenêtre |
| Idem, calcaire en gisement pur | Mk.1 pur = 120/min ≥ 90 → 1 Foreuse Mk.1, 90/120 × 5 = 3,75 MW |
| Lien `#usine:ModularFrameHeavy*2;;Stone=MinerMk3.Pure` | 180 calcaire/min sur gisement pur en Mk.3 : 180/480 × 45 = 16,88 MW ; « Partager » redonne le même lien |
| Train, 1 400 minerai/min, aller-retour 4 min + arrêts | wagon 3 200 ÷ 4,9 min = 653,06/min → 3 wagons |
| Drones, 400 minerai de fer/min, aller-retour 3 min, 2 km, batteries | 1 drone = 900 ÷ 3 = 300/min → 2 drones ; 24 000 + 6 × 2 000 = 36 000 MJ = 6 batteries par aller-retour ; 2 × 6 ÷ 3 = 4 batteries/min |
| Idem en carburant de fusée conditionné | 36 000 ÷ 7 200 = 5 par aller-retour ; 2 × 5 ÷ 3 = 3,33/min |
| Idem en batteries, liste des carburants | 7 options avec icône ; ↓ puis Entrée : carburant conditionné, 36 000 ÷ 750 = 48 par aller-retour, 2 × 48 ÷ 3 = 32/min, focus rendu au bouton |
| Idem, distance saisie 0 km | compte pour 1 km : 30 000 MJ = 40 carburants conditionnés, 2 × 40 ÷ 3 = 26,67/min ; le champ affiche 1 en le quittant |
| Idem avec tapis Mk.3 vers les quais | 2 × 270 = 540/min par quai → 3 quais ; 1 400 ÷ 3 = 466,67/min par quai → 2 tapis Mk.3 ; seul le repère « conteneur industriel » s'affiche |
| Importer (modale) | bouton désactivé pour un champ vide, `…/#usine` (« aucune pièce »), un lien sans `#usine`, des pièces inconnues ; actif pour un lien valide ; lien valide entouré d'espaces : « Lien valide : 1 pièce (Cadre modulaire lourd) » ; usine 1 choisie : bouton « Remplacer l'usine 1 » et avertissement, puis remplacement, 341,54 minerai de fer, toujours une seule usine |
| Lien `#usine:ModularFrameHeavy*2;IronIngot=Alternate_PureIronIngot` | 341,54 minerai ; « Partager » redonne le même lien ; `#usine` remplace le lien dans l'historique (longueur 2) |
| Historique : fiche Plaque de fer, fiche Barre de fer, Mon usine, Transport | 3 entrées ajoutées ; Précédent ×3 : Mon usine, Barre de fer, Plaque de fer |
| Historique des usines (usines 1, 2, 3 ; Transport en saisie libre) : Mon usine, usine 2, usine 3, Transport, « Ressources de Mon usine », usine 1 | 5 entrées ; Précédent ×5 : Transport usine 3, Transport saisie libre, Mon usine 3, 2, 1 ; Suivant ×2 : usine 2, usine 3 ; usine 3 supprimée (2 active) : Précédent saute l'entrée de l'usine 2 et affiche l'usine 1 ; usine 2 ouverte puis supprimée : Précédent reste sur la première entrée (usine 1) |
| Arbres de Cadre modulaire lourd 2/min (onglet Arbres et détail d'une étape) | seul le premier niveau est déplié ; un clic ne change que le nœud cliqué, y compris après le dépliage d'une autre étape (re-rendu des résultats) |
| Lingot d'aluminium 150/min, détail de l'étape Solution d'alumine | 225 rebuts → 150 solution d'alumine → 150 × 50/120 = 62,5 silice réutilisée : « Destination : 150 m³/min pour Rebuts d'aluminium » et « Surplus réutilisé : Silice +62,5/min pour Lingot d'aluminium » ; la ligne Silice affiche 125/min (187,5 − 62,5), sans « récupérés » |
| Lingot de fer 65/min en Lingot de fer pur + Plaque de fer 20/min, onglet Arbres puis menu des recettes | Lingot de fer pur : 13 lingots / 12 s = 65/min par Raffinerie, standard 1 / 2 s = 30/min ; arbre : ni Alt. ni pastille de gain sur le Lingot de fer ; menu des recettes du Lingot de fer : basique 50/min ×1,67, alliage 75/min ×2,5, lessivé 100/min ×3,33, pur ×2,17, rien sur la standard ni sur « Fourni de l'extérieur » |
| Charbon compacté 25/min, choix « Carburant ionisé » enregistré | choix retiré au chargement ; Alt. Charbon compacté (5 charbon + 5 soufre → 5) : 25 charbon + 25 soufre ; menu des recettes : « Charbon compacté » et « Fourni de l'extérieur » seulement, sans barre de défilement (0 px de débordement ; la bordure en laissait 2) |
| Arbre de Lingot d'aluminium 150/min à 390 px, Rebuts d'aluminium déplié | aucune ligne longue ne laisse le triangle seul sur sa ligne ; l'icône de machine reste sur la ligne de son nombre ; les entrées des Rebuts (Solution d'alumine, dépliable, et Charbon, brut) ont leurs icônes alignées |
| Fiche Eau, pour 1 m³ | groupes « Autres recettes · 1 » et « Obtenu en sous-produit · 7 », fermés, sans Alt. dans leur titre ; Alt. sur les 4 recettes alternatives ; une section dépliée reste ouverte après un passage par Mon usine, se referme après la fiche Rebuts d'aluminium ; Rebuts d'aluminium (240 solution + 120 charbon → 360 rebuts + 120 eau) : 2 solution d'alumine + 1 charbon par m³, soit 2 bauxite + 3 m³ d'eau + 1 charbon (plus de valeurs qui explosent) |
| Anciennes clés (`sp-factory`, `sp-choice-f`, `sp-extract`, `via` de `sp-transport`) | une usine « 1 » dans `sp-factories`, avec ses recettes, son extraction et ses choix de transport |
| Fiche Charbon compacté, « Pour 1 machine/min » | étiquette « Sous-produit » ; message « Aucune recette standard ne fabrique cette pièce en produit principal. Elle sort en sous-produit de 2 recettes standard, ou se fabrique directement avec une recette alternative. « Ajouter à mon usine » utilise cette recette alternative. » ; groupes « Autres recettes · 1 » et « Obtenu en sous-produit · 4 » ; fenêtre d'ajout sans liste de recettes, « 1 Assembleuse (recette alternative) produit 25/min » (5 / 12 s), pré-rempli 25, aucun choix de recette enregistré |
| Fiche Électrolimace bleue, Utilisé dans | Éclat de charge, Carburant ionisé, Carburant ionisé conditionné, Matrice de charge extraterrestre ; le Charbon compacté n'y est plus |
| Fiche Plaque de fer, Utilisé pour construire | 55 bâtiments ; Production · 3 : Atelier d'équipement 6 (6 plaques + 4 barres), Établi 3 (3 plaques + 3 barres, infobulle « Coût : 3 Plaque de fer · 3 Barre de fer »), Foreuse Mk.1 10 (1 foreuse portable + 10 plaques + 10 béton), pastilles « icône + nom » seulement ; infobulle de l'Établi « Coût : 3 Plaque de fer · 3 Barre de fer » avec « 3 Plaque de fer » en orange ; « Architecture · 19 » repliée ; filtre « foreuse » : 1 bâtiment ; les trois sections ne se replient pas ; le groupe Production replié reste replié après le filtre et sur la fiche Barre de fer |
| Icônes de bâtiments (`buildings[…].ico`) | fichier présent dans `assets/images/buildings/` |
| Fiche Turbocarburant | recette standard « Turbocarburant » (`Recipe_Alternate_Turbofuel_C`) : « Raffinerie, Recette standard · 1 machine produit 18,75 m³/min » (5 / 16 s), sans étiquette ; infobulle Alt. d'Alt. Charbon compacté « …débloquée par une recherche du M.A.M. », du Lingot de fer « …débloquée avec un disque dur » |
| Ajouter Turbocarburant, « Pour 1 machine/min », données modifiées (Turbocarburant marqué alternatif) | 3 recettes proposées (Turbocarburant, choisie, mélangé, lourd) ; pré-rempli 18,75 (5 / 16 s), puis 45 avec Turbocarburant mélangé (1 Mélangeur) ; usine 1 : 45 m³/min et choix `Recipe_Alternate_TurboBlendFuel_C` |
| Fiche Plaque de fer (2 plaques / 6 s = 20/min par Constructeur), « Pour 1 machine/min », aucune usine | libellé « Pour 1 machine/min » ; fenêtre pré-remplie à 20, sans choix d'usine ; usine « 1 » créée avec 20/min |
| Idem en « Pour 1 pièce », puis Entrée | pré-rempli à 1, usines proposées « 1 » (choisie) et « + Nouvelle usine » ; « Déjà 20/min dans cette usine : le débit passera à 21/min. » ; 21/min |
| Idem, nouvelle usine | nom proposé « 2 » ; « 1 » refusé (« Une autre usine porte déjà ce nom. ») ; « Nord » créée avec 12,5/min et devient active (compteur 1) ; le « + » du catalogue ouvre la même fenêtre |
| Deux usines dans Mon usine | changer d'usine, renommer (doublon refusé, Entrée valide), vider (l'usine reste, sans pièce), supprimer après confirmation |
| 5 usines, à 390 px | « + » grisé avec l'infobulle « Maximum de 5 usines atteint… », un clic n'ouvre pas de fenêtre (toast) ; « + Nouvelle usine » grisé dans la fenêtre d'ajout ; aucun débordement |
| Lien `#usine:AluminumIngot*60` avec une usine existante | « Ouvrir dans une nouvelle usine » : usines 1 (Plaque de fer) et 2 (Lingot d'aluminium) ; en choisissant l'usine 1 : « Remplacer l'usine 1 », une seule usine |
| Transport, Ressources de Mon usine, usines 1 (plaque de fer 20/min) et 2 (lingot d'aluminium 60/min) | usine 1 : Minerai de fer ; usine 2 : Bauxite, Eau, Charbon, Quartz brut ; le train choisi pour le minerai reste dans l'usine 1 seulement |
| « + » du catalogue (Barre de fer) | survol du bouton, autre ligne, retour sur la ligne : fond normal, pas la couleur de survol ; fenêtre ouverte puis Annuler, pointeur sur une autre ligne : bouton caché |
| Recherche du catalogue | « boitier » trouve Boîtiers en aluminium ; « PETROLE BRUT » et « pétrole brut » trouvent Pétrole brut, et lui seul |
| Les trois vues à 390 px | aucun défilement horizontal |
| Toutes les pages testées | aucune ressource en erreur HTTP (404…) ni échec réseau ; le script Cloudflare Web Analytics se charge, ses envois vers `cloudflareinsights.com` sont simulés (refusés par CORS depuis localhost, et pas de visite de test dans les statistiques) |
| Catalogue, Constructeur | titre « Bâtiments 272 », Architecture repliée ; infobulle « Coût : 2 Plaque de fer renforcée · 8 Câble », « Consommation : 4 MW à 100 % » ; fiche : 24 minerai de fer (1 plaque renforcée = 6 plaques (9 lingots) + 12 vis (3 lingots)) et 8 minerai de cuivre (1 câble = 2 fils = 1 lingot de cuivre), 4 MW, « Standard · 37 » et « Alternatives · 11 », Barre de fer 15/min → 15/min (1 lingot / 4 s) |
| Fiche Centrale nucléaire | barre d'uranium 750 000 MJ : 2 500 × 60 ÷ 750 000 = 0,2/min, 50 déchets par barre → 10/min, eau 2 500 × 1,6 × 60 ÷ 1 000 = 240 m³/min ; 3 carburants |
| Fiche Générateur à charbon | charbon 300 MJ : 75 × 60 ÷ 300 = 15/min ; eau 75 × 10 × 60 ÷ 1 000 = 45 m³/min ; aucun déchet |
| Fiche Foreuse Mk.3 | 120 / 240 / 480 par minute en gisement impur / normal / pur ; Précédent ×3 revient au Constructeur |
| Pastille Établi (« Utilisé pour construire » de la Plaque de fer), machine de Mon usine (Cadre modulaire lourd 2/min) | fiche de l'Établi avec la note « Fabrication à la main » ; « Façonneuse » ouvre `#bat-manufacturermk1`, Précédent revient à Mon usine |
| Icônes référencées par `data.json` (`ico`) et `machines` | fichier présent dans `assets/images/` |

Tout nouveau calcul ajoute un cas ici et dans `tests/smoke.js`, avec le détail du calcul à la main.
